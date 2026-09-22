"""배포할 때 **무엇을 넣어야 하는지**를 코드에서 뽑습니다. 의존 0.

**왜 필요한가.** ECS 태스크 정의는 **콘솔에만 있고 저장소에 없습니다.** 그래서 코드에
`${NEW_KEY}` 를 하나 더하면 그것을 어디에 넣어야 하는지가 아무 데도 안 적힙니다 —
**배포할 때 처음 압니다.** `deploy-keys.txt` 가 그 목록이고 여기가 코드와 대조합니다.

⚠️ **랩이 「local 로 도니까」가 이유였던 시절이 있었습니다.** `application-local.yml` 이
43개를 리터럴로 채워 줘서 운영이 요구하는 `${VAR}` 들이 랩에서 한 번도 안 풀렸습니다.
APP-640 이 랩을 `dev` 프로필로 옮기면서 그 바닥을 걷어냈고, 이제 키를 안 주면 **랩이
그 자리에서 죽습니다.** 그래서 이 파일의 값은 랩보다 **ECS 쪽에 더 있습니다** — 그리고
랩 기동으로는 못 잡는 셋(`unreachable` · `web/.env.example` · `domain_keys`)이 남습니다.

ECS 는 태스크 정의가 Secrets Manager 에서 읽어 env 로 넣습니다. EC2(랩)는
`secrets.sh` 가 파일로 떨궈 `--env-file` 로 넣습니다. **넣는 방법은 다르지만
넣어야 하는 목록은 같습니다.** 그 목록이 여태 **어디에도 안 적혀 있었습니다** —
태스크 정의는 콘솔에만 있고 저장소에 없습니다.

`deploy-keys.txt` 가 그 목록이고, 이 파일이 **코드와 맞는지** 봅니다.
어긋나면 빨강입니다. `--write` 로 다시 씁니다.
"""

# 박스의 python 이 3.9 라 `str | None` 을 런타임에 못 읽습니다. 주석으로만 쓰게 미룹니다.
from __future__ import annotations

import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SERVER = ROOT / "heymoa-server/src/main/resources"
AI_SETTINGS = ROOT / "heymoa-ai/src/heymoa/infrastructure/config/settings.py"
EXPECTED = HERE / "deploy-keys.txt"

# `${VAR}` 만 찾습니다. `${VAR:기본}` 은 없어도 뜨므로 **넣어야 하는 것이 아닙니다.**
PLACEHOLDER = re.compile(r"\$\{([A-Z_][A-Z0-9_]*)\}")


#: 프로필 문서를 여는 줄. `spring.config.activate.on-profile` 의 값입니다.
ON_PROFILE = re.compile(r"^\s*on-profile:\s*([a-z][a-z0-9-]*)\s*$", re.M)


def documents() -> dict:
    """`application.yml` 을 프로필별 문서로 가릅니다 (APP-640 에서 한 파일이 됐습니다).

    키는 `None`(공통) · `"local"` · `"dev"` · `"prod"`, 값은 `(시작 줄, 본문)` 입니다.
    줄 번호를 들고 다니는 이유는 [domain_keys] 가 「어디를 고쳐야 하나」를 줄까지
    찍어 주기 때문입니다.

    🔴 **문서를 안 가르면 네 프로필이 한 이름공간으로 뭉개집니다.** [yml_paths] 가
    들여쓰기로 경로를 쌓는데 `---` 를 모르면 prod 의 `datasource` 가 dev 의 것으로
    이어 붙습니다.
    """
    f = SERVER / "application.yml"
    if not f.exists():
        sys.exit(f"✗ {f} 를 못 봤습니다. 저장소 배치가 바뀌었나요?")
    out, start, buf = {}, 1, []

    def close(first_line: int, lines: list) -> None:
        body = "\n".join(lines)
        m = ON_PROFILE.search(body)
        out[m.group(1) if m else None] = (first_line, body)

    for i, line in enumerate(f.read_text().splitlines(), 1):
        if line.rstrip() == "---":
            close(start, buf)
            start, buf = i + 1, []
            continue
        buf.append(line)
    close(start, buf)
    if None not in out:
        sys.exit(f"✗ {f} 에 공통 문서가 없습니다.")
    return out


def yml_keys(profile: str | None = None) -> set:
    """그 문서가 **기본값 없이** 요구하는 `${VAR}` 들."""
    docs = documents()
    if profile not in docs:
        sys.exit(f"✗ application.yml 에 `{profile}` 문서가 없습니다.")
    return set(PLACEHOLDER.findall(docs[profile][1]))


def ai_keys() -> tuple:
    """pydantic 필드에서 (전부, 기본값이 없는 것) 을 뽑습니다."""
    if not AI_SETTINGS.exists():
        sys.exit(f"✗ {AI_SETTINGS} 를 못 봤습니다.")
    text = AI_SETTINGS.read_text()
    every, required, risky = set(), set(), set()
    # `Field(...)` 한 덩이가 여러 줄에 걸칩니다. alias 를 기준으로 그 덩이를 봅니다.
    for m in re.finditer(r"Field\((.*?)\)\s*$", text, flags=re.S | re.M):
        body = m.group(1)
        alias = re.search(r'alias="([A-Z_][A-Z0-9_]*)"', body)
        if not alias:
            continue
        every.add(alias.group(1))
        if "default" not in body:
            required.add(alias.group(1))
        # 🔴 **기본값이 있다고 안전한 게 아닙니다.** `localhost` 나 빈 비밀은
        #    「개발용」이라는 뜻이고, 운영에서 그 값으로 뜨면 **안 터지고 조용히
        #    틀린 곳에 붙습니다.** server 는 없으면 아예 안 뜨는데(placeholder),
        #    ai 는 **뜨고 돕니다.** 두 저장소의 실패 방향이 반대입니다.
        elif re.search(r'default=(SecretStr\(""\)|""|DEFAULT_[A-Z_]+)', body) or "localhost" in body:
            risky.add(alias.group(1))
    return every, required, risky


WEB = ROOT / "heymoa-web"
#: 설정이 아니라 도구가 보는 것. 목록에 섞이면 「넣어야 하는 것」처럼 보입니다.
WEB_SKIP = {"CI", "ROOT", "NODE_ENV"}


def web_keys() -> tuple:
    """web 이 읽는 env 를 소스에서 훑습니다. `node_modules`·`.next` 는 뺍니다.

    🔴 **`NEXT_PUBLIC_*` 은 빌드 때 문자열로 박힙니다.** 그래서 이쪽은 컨테이너를
       다시 띄운다고 안 바뀝니다 -- **다시 빌드해야** 합니다. 나머지는 런타임입니다.
       둘을 갈라 보여야 「고쳤는데 왜 그대로지」를 안 겪습니다.
    """
    if not WEB.is_dir():
        sys.exit(f"✗ {WEB} 를 못 봤습니다.")
    seen = set()
    skip = {"node_modules", ".next", ".git", "dist"}
    for f in WEB.rglob("*"):
        if f.is_dir() or f.suffix not in (".ts", ".tsx", ".mjs", ".js"):
            continue
        if skip & set(f.relative_to(WEB).parts):
            continue
        seen |= set(re.findall(r"process\.env\.([A-Z_][A-Z0-9_]*)", f.read_text(errors="replace")))
    seen -= WEB_SKIP
    build = {k for k in seen if k.startswith("NEXT_PUBLIC_")}
    return sorted(build), sorted(seen - build)


#: 도메인이 바뀌면 같이 움직이는 것들. **손으로 세지 않습니다** -- L-82 를 적을 때
#  열한 개라 했다가 열두 개로 고쳤고([L-88]), `./lab isolate` 가 또 하나를
#  찾아냈습니다([L-99] 의 `APP_API_BASE_URL`). **세 번 틀린 목록은 손으로 세는 것이
#  문제**입니다. 소스에서 뽑습니다.
DOMAIN_MARK = re.compile(r"\$\{app\.(web|api)\.base-url\}")


def domain_keys() -> list:
    """`${app.*.base-url}` 을 쓰는 자리 + 도메인을 직접 적는 자리."""
    rows = []
    # 한 파일이 되면서 줄 번호가 **진짜**가 됐습니다 -- 전에는 파일 둘을 각자 세느라
    # 값이 도메인인 자리 둘을 손으로 박아 뒀어야 했습니다 (APP-640).
    for profile, (start, body) in documents().items():
        where = f"server/application.yml[{profile or '공통'}]"
        for offset, line in enumerate(body.splitlines()):
            i = start + offset
            if DOMAIN_MARK.search(line):
                key = line.strip().split(":")[0].strip("- ")
                rows.append((f"{where}:{i}", key, "밖에 등록" if "callback" in line or "redirect" in line else ""))
            elif "heymoa.app" in line:
                rows.append((f"{where}:{i}", line.strip().split(":")[0], ""))
            # 값이 도메인인 env. `${app.*}` 를 안 써서 위 훑기에 안 걸립니다 --
            # **훑는 규칙 하나로는 늘 모자랍니다.**
            elif "ANALYSIS_AI_BASE_URL" in line or "ANALYSIS_AI_CALLBACK_BASE_URL" in line:
                rows.append((f"{where}:{i}", line.strip().split(":")[0], ""))
    # 다른 저장소
    rows.append(("heymoa-ai/settings.py", "SERVER_BASE_URL", ""))
    rows.append(("heymoa-ai/settings.py", "TRUSTED_CALLBACK_ORIGINS", ""))
    rows.append(("heymoa-web", "NEXT_PUBLIC_API_BASE_URL", "Vercel 환경변수"))
    rows.append(("heymoa-web", "API_ORIGIN", ""))
    # 코틀린 한 곳 -- cors 목록을 그대로 씁니다
    rows.append(("server/TranscriptionStompConfig.kt", "setAllowedOrigins", ""))
    return rows


#: 프레임워크·런타임이 제 이름으로 받는 것. 우리 코드에 없는 게 정상입니다.
FRAMEWORK = ("SPRING_", "OTEL_", "JAVA_", "AWS_", "POSTGRES_", "LOGGING_", "MANAGEMENT_",
             "SERVER_PORT", "PYTHON", "UV_", "NODE_", "HOSTNAME", "PORT", "TZ")


def yml_paths(profile: str | None = None) -> set:
    """그 문서의 **모든 키 경로**를 들여쓰기로 훑어 환경변수 이름으로 바꿉니다.

    `${VAR}` 로 이름이 박힌 것만 보면 안 됩니다 -- 리터럴로 적힌 키도 환경변수로
    덮을 수 있고(**환경변수가 yml 을 이깁니다**), 그게 랩이 쓰는 주된 길입니다.
    의존을 안 늘리려고 파서를 안 씁니다. 이 파일엔 인라인 맵도 앵커도 없습니다.

    🔴 **문서마다 따로 훑습니다.** 들여쓰기 스택을 `---` 에서 안 비우면 prod 의
    `datasource` 가 dev 문서 뒤에 이어 붙어 없는 경로가 생깁니다.
    """
    out, stack = set(), []
    for line in documents()[profile][1].splitlines():
        if not line.strip() or line.lstrip().startswith("#") or ":" not in line:
            continue
        indent = len(line) - len(line.lstrip())
        key = line.strip().split(":")[0].strip()
        if not re.fullmatch(r"[a-z][a-z0-9.-]*", key):
            continue
        while stack and stack[-1][0] >= indent:
            stack.pop()
        stack.append((indent, key))
        out.add(re.sub(r"[.-]", "_", ".".join(k for _, k in stack)).upper())
    return out


def compose_env() -> dict:
    """compose.yml 이 서비스마다 넘기는 환경변수 이름."""
    out, cur = {}, None
    for line in (HERE / "compose.yml").read_text().splitlines():
        top = re.match(r"^  ([a-z][a-z0-9-]*):\s*$", line)
        if top:
            cur = top.group(1)
            out[cur] = []
        env = re.match(r"^\s{6}([A-Z_][A-Z0-9_]*):", line)
        if env and cur:
            out[cur].append(env.group(1))
    return out


def unreachable() -> list:
    """🔴 **compose 가 넘기는데 받는 코드가 없는 것.**

    스프링도 pydantic 도 **모르는 키에 오류를 안 냅니다.** 그래서 이런 줄은 주석까지
    붙은 채로 몇 달을 삽니다 -- 「막아 뒀다」고 적힌 가드가 실은 아무것도 안 막는
    상태입니다. 2026-09-16 에 아홉 개를 이렇게 찾았습니다(L-129).
    """
    # ⚠️ `yml_keys` 는 **기본값 없는** `${VAR}` 만 봅니다 -- 「넣어야 하는 것」의 정의라
    #    그게 맞습니다. 여기서는 `${VAR:기본}` 도 닿는 이름이라 따로 훑습니다.
    #    안 그러면 `REDIS_HOST` 같은 멀쩡한 줄이 거짓 빨강이 됩니다(처음 판이 여덟 냈습니다).
    named, server = set(), set()
    for profile, (_, body) in documents().items():
        named |= set(re.findall(r"\$\{([A-Z_][A-Z0-9_]*)[:}]", body))
        server |= yml_paths(profile)
    server |= named
    every, _, _ = ai_keys()
    direct = set(re.findall(r'os\.environ\.get\("([A-Z_][A-Z0-9_]*)"',
                            (AI_SETTINGS.parent / "aws_secrets.py").read_text()
                            + AI_SETTINGS.read_text()))
    wb, wr = web_keys()
    know = {"server": server, "ai": every | direct, "web": set(wb) | set(wr)}
    bad = []
    for svc, keys in compose_env().items():
        if svc not in know:
            continue
        for k in keys:
            if not k.startswith(FRAMEWORK) and k not in know[svc]:
                bad.append((svc, k))
    return bad


def report() -> list:
    common = yml_keys()
    prod_only = yml_keys("prod") - common
    _, ai_req, ai_risky = ai_keys()
    lines = []
    lines.append(("server · 없으면 안 뜸", sorted(common)))
    lines.append(("server · prod 에서 더", sorted(prod_only)))
    lines.append(("ai · 없으면 안 뜸", sorted(ai_req)))
    # 🔴 목록이 비었다고 「넣을 게 없다」가 아닙니다. **조용히 개발값으로 뜹니다.**
    lines.append(("ai · 없어도 뜨지만 개발값", sorted(ai_risky)))
    web_build, web_run = web_keys()
    lines.append(("web · 빌드에 박힘 (다시 빌드해야 바뀜)", web_build))
    lines.append(("web · 런타임 (다시 띄우면 바뀜)", web_run))
    return lines


def flatten(lines) -> list:
    out = []
    for title, keys in lines:
        for k in keys:
            out.append(f"{title}\t{k}")
    return out


def main() -> int:
    lines = report()
    want = flatten(lines)

    if "--write" in sys.argv:
        EXPECTED.write_text("\n".join(want) + "\n")
        print(f"✓ {EXPECTED.name} 에 {len(want)}줄을 적었습니다.")
        return 0

    for title, keys in lines:
        print(f"\n\033[2m{title}  ({len(keys)})\033[0m")
        for k in keys:
            print(f"  {k}")
        if not keys:
            print("  \033[2m(없음)\033[0m")

    # ⚠️ 예시 파일이 낡으면 **처음 붙는 사람이 제일 먼저 밟습니다.**
    example = WEB / ".env.example"
    if example.exists():
        have = set(re.findall(r"^([A-Z_][A-Z0-9_]*)=", example.read_text(), flags=re.M))
        b, r = web_keys()
        missing = [k for k in b + r if k not in have]
        if missing:
            print(f"\n\033[2mweb/.env.example  ({len(have)}/{len(b) + len(r)})\033[0m")
            for k in missing:
                print(f"  · 예시에 없습니다: {k}")

    bad = unreachable()
    if bad:
        print(f"\n\033[2mcompose 가 넘기는데 **닿지 않는 것**  ({len(bad)})\033[0m")
        for svc, k in bad:
            print(f"  ✗ {svc:8} {k}  \033[2m← 받는 코드가 없습니다. 조용히 버려집니다\033[0m")

    dk = domain_keys()
    print(f"\n\033[2m도메인이 바뀌면 같이 움직이는 곳  ({len(dk)})\033[0m")
    for where, key, note in dk:
        tail = f"   \033[2m← {note}\033[0m" if note else ""
        print(f"  {where:44} {key}{tail}")

    print()
    if not EXPECTED.exists():
        print(f"✗ {EXPECTED.name} 이 없습니다. `python3 config.py --write` 로 만드세요.")
        return 1
    have = [l for l in EXPECTED.read_text().splitlines() if l.strip()]
    added = [l for l in want if l not in have]
    gone = [l for l in have if l not in want]
    if not added and not gone:
        print(f"✓ {EXPECTED.name} 이 코드와 맞습니다 ({len(want)}개).")
        # 🔴 목록이 맞아도 **닿지 않는 노브가 있으면 초록이 아닙니다.** 그쪽은
        #    「넣을 것」이 아니라 「넣었는데 안 들어간 것」이라 더 조용합니다.
        return 1 if bad else 0
    # 🔴 **늘어난 쪽이 위험합니다.** 새 키는 배포할 때 컨테이너가 안 뜨는 모습으로
    #    처음 드러납니다. 줄어든 쪽은 지우면 그만입니다.
    for l in added:
        print(f"  ✗ 코드에 새로 생겼습니다: {l.split(chr(9))[1]}  ({l.split(chr(9))[0]})")
    for l in gone:
        print(f"  · 코드에서 없어졌습니다: {l.split(chr(9))[1]}")
    print(f"\n✗ 목록이 어긋납니다. **배포 전에 넣을 곳을 정하세요** — "
          f"ECS 는 태스크 정의, EC2 는 secrets.env.\n"
          f"  정했으면: python3 config.py --write")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
