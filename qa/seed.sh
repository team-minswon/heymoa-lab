#!/usr/bin/env bash
# QA 계정 둘(A=ADMIN, B=MEMBER)·로그인 없는 셋째 멤버 김민수(원고의 셋째 목소리)와 워크스페이스 하나를 DB 에 직접 넣고, 쿠키로 심을 토큰을 만듭니다.
# 구글 OAuth 를 건너뜁니다 — 서버는 HS256 서명과 sub·token_type 만 봅니다.
# usage: qa/seed.sh N   → qa/state/env-00N-{a,b}.json (Playwright storageState)
# 자기 일(psql·서명 키·토큰 쓰기)이 실패하면 비0 입니다. qa/run.sh 가 매번 부르고 그 exit 를 pf:seed 로 봅니다.
set -euo pipefail
cd "$(dirname "$0")/.."
N="${1:?환경 번호}"; ENV=$(printf 'env-%03d' "$N")
PG="heymoa-$ENV-postgres-1"
docker exec -i "$PG" sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d heymoa' <<'SQL'
INSERT INTO workspaces (id,name,created_at,updated_at) VALUES ('0QA000000W001','QA 워크스페이스',now(),now()) ON CONFLICT DO NOTHING;
INSERT INTO users (id,name,email,created_at,updated_at) VALUES
  ('0QA00000000A1','박지훈','qa-a@lab.invalid',now(),now()),
  ('0QA00000000B1','이서연','qa-b@lab.invalid',now(),now()),
  ('0QA00000000C1','김민수','qa-c@lab.invalid',now(),now()) ON CONFLICT DO NOTHING;
INSERT INTO workspace_members (id,workspace_id,user_id,role,created_at,updated_at) VALUES
  ('0QA000000M0A1','0QA000000W001','0QA00000000A1','ADMIN',now(),now()),
  ('0QA000000M0B1','0QA000000W001','0QA00000000B1','MEMBER',now(),now()),
  ('0QA000000M0C1','0QA000000W001','0QA00000000C1','MEMBER',now(),now()) ON CONFLICT DO NOTHING;
SQL
# 서명 키는 **돌고 있는 server 가 실제로 받은 값**에서 읽습니다 — secrets.env 는 비어 있고
# secrets.sh 가 기동 때 주입합니다. 파일을 믿으면 틀린 키로 서명합니다.
SECRET="$(docker exec "heymoa-$ENV-server-1" printenv ACCESS_TOKEN_SECRET)"
[ -n "$SECRET" ] && [ "${SECRET#\$}" = "$SECRET" ] || { echo "✗ 서명 키를 못 찾았습니다"; exit 1; }
HOST="$(grep -m1 '^LAB_ORIGIN=' "envs/$ENV/.env" | cut -d= -f2- | sed 's#https://##')"
SECRET="$SECRET" HOST="$HOST" ENV="$ENV" python3 - <<'PY'
import base64,hashlib,hmac,json,os,time
b=lambda x: base64.urlsafe_b64encode(x).rstrip(b'=').decode()
for who,uid in (('a','0QA00000000A1'),('b','0QA00000000B1')):
    now=int(time.time())
    h=b(json.dumps({"alg":"HS256"}).encode()); p=b(json.dumps({"sub":uid,"token_type":"access","iat":now,"exp":now+12*3600}).encode())
    s=b(hmac.new(os.environ['SECRET'].encode(),f'{h}.{p}'.encode(),hashlib.sha256).digest())
    st={"cookies":[{"name":"access_token","value":f'{h}.{p}.{s}',"domain":os.environ['HOST'],"path":"/","expires":now+12*3600,"httpOnly":True,"secure":True,"sameSite":"Lax"}],"origins":[]}
    json.dump(st,open(f"qa/state/{os.environ['ENV']}-{who}.json",'w'))
    print(f"exp {who.upper()}={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now+12*3600))}")   # report.py 가 infra/token 에 씀(값은 안 씀)
PY
echo "✓ $ENV QA 계정 A·B · 토큰 12시간 → qa/state/$ENV-{a,b}.json (먹는지는 run.sh 의 pf:token 이 봅니다)"
