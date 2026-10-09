#!/usr/bin/env python3
"""report.py — 관찰 규칙 · 분류(RULES) · digest 바이트 상한 · why 의 ref 별 출력. usage: python3 qa/test_report.py  (조용하면 통과)
분류는 qa/fixtures 의 실행 조각(명세 3절 기대 분류 표)과 합성 실행으로 봅니다. DB 는 임시 사본(LAB_DB), S3 는 끕니다."""
from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
FIX = HERE / "fixtures"
report = HERE / "report.py"

# ── 관찰 ─────────────────────────────────────────────────────────────────────
# db.txt 는 20260923T233858Z 에서 줄인 것 — 같은 할 일 두 쌍, 담당이 화자 라벨인 할 일 여섯(관찰하지 않음: 라벨은 읽을 때 이름이 됩니다).
DB = """######## 0RQ4F26CTE8P9
== 화자
 speaker_label | participant_id | edited_by_user_id
---------------+----------------+-------------------
 A             | 0RQ4F300AE8Q3  | 0QA00000000A1
 B             | 0RQ4F26G6E8Q6  | 0QA00000000A1
(2 rows)

== 이 프로젝트의 할 일
 task_status | assignee_label |  due_date  |                                content
-------------+----------------+------------+-----------------------------------------------------------------------
 OPEN        | B              | 2026-09-24 | 오늘 오후까지 마케팅팀에 푸시 알림 문구 검토 요청을 보낸다. (QA 수
 OPEN        | A              | 2026-09-30 | 출시 공지 초안을 수요일까지 작성해서 공유한다.
 OPEN        | B              | 2026-09-25 | 지훈 님이 결제 실패 사례와 환불 절차를 추가한 고객 문의 대응 매뉴얼을
 OPEN        | B              | 2026-09-25 | 지훈 님이 결제 실패 사례와 환불 절차를 추가한 고객 문의 대응 매뉴얼을
 OPEN        | B              |            | 이번 초안에 서버 부하 테스트를 한 번 더 실행하고 결과를 다음 회의 때
 OPEN        |                | 2026-09-27 | 부하 테스트는 이번 주 안에 실행한다.
 OPEN        | B              |            | 이번 초안에 서버 부하 테스트를 한 번 더 실행하고 결과를 다음 회의 때
(7 rows)
"""
CLEAN = """######## N1
== 화자
 speaker_label | participant_id | edited_by_user_id
---------------+----------------+-------------------
 A             | P1             | U1
(1 row)

== 이 프로젝트의 할 일
 task_status | assignee_label |  due_date  | content
-------------+----------------+------------+---------
 OPEN        | 박지훈         | 2026-09-24 | 알림 문구 검토 요청
 OPEN        | 이서연         | 2026-09-30 | 출시 공지 초안 작성
(2 rows)
"""
QUIET = {**os.environ, "LAB_DB": "/nonexistent/lab.db", "LAB_QA_S3": ""}


def observe(db: str):
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / "db.txt").write_text(db)
        subprocess.run([sys.executable, report, d, "N"], check=True, capture_output=True, env=QUIET)
        o = Path(d) / "observations.json"
        md = (Path(d) / "report.md").read_text()
        return (json.loads(o.read_text()) if o.exists() else None), md


items, md = observe(DB)
kinds = [i["kind"] for i in items]
assert kinds.count("dup-task") == 2, items
assert "speaker-assignee" not in kinds, items          # 오탐이라 지웠습니다(명세 7절)
assert all(i["id"] == f"obs:{i['kind']}" and i["streak"] >= 1 for i in items), items
assert md.index("## 관찰") < md.index("## DB 판정"), "관찰은 보고서 맨 위"

items, md = observe(CLEAN)
assert items is None and "## 관찰" not in md, (items, md)

# 타임라인은 UTC 로 정렬하고 KST 로 보입니다. 첫 줄과 날짜가 바뀐 줄에만 MM-DD, 시각이 없는 줄은 원문.
with tempfile.TemporaryDirectory() as d:
    (Path(d) / "logs").mkdir()
    (Path(d) / "logs" / "server.log").write_text(
        "2026-09-24T14:59:59.9Z WARN a\n"
        "2026-09-24T15:00:00.12Z WARN b\n"
        "2026-09-24T15:00:00.200000000Z WARN c\n"
        "Error response from daemon: No such container N\n")
    (Path(d) / "events.jsonl").write_text('{"at":"2026-09-24T15:00:00.100Z","kind":"note","url":"x"}\n')
    subprocess.run([sys.executable, report, d, "N"], check=True, capture_output=True, env=QUIET)
    md = (Path(d) / "report.md").read_text()
    tl = md[md.index("## 타임라인"):]
    assert "\n09-24 23:59:59.900 server" in tl, tl
    assert "\n09-25 00:00:00.100 browser" in tl, tl
    assert "\n00:00:00.120 server" in tl, tl   # docker 는 소수부 끝 0 을 자릅니다
    assert "\n00:00:00.200 server" in tl, tl
    assert tl.index("23:59:59.900") < tl.index("00:00:00.100") < tl.index("00:00:00.120") < tl.index("00:00:00.200") < tl.index("Error server"), tl

# ── 분류 · digest · why ──────────────────────────────────────────────────────
TMP = Path(tempfile.mkdtemp(prefix="test-report-"))
RUNS = TMP / "runs"
ENV = {**os.environ, "LAB_DB": str(TMP / "lab.db"), "LAB_QA_RUNS": str(RUNS), "LAB_QA_S3": ""}
subprocess.run(["node", "--no-warnings", ROOT / "platform" / "labdb.mjs", "runs", "0"], env=ENV, check=True, capture_output=True)
con = sqlite3.connect(ENV["LAB_DB"])
COLS = {t: [r[1] for r in con.execute(f"PRAGMA table_info({t})")] for t in ("qa_runs", "qa_steps", "qa_checks", "deployments")}


def put(table: str, row: dict):
    row = {k: (json.dumps(v) if isinstance(v, (dict, list)) else v) for k, v in row.items() if k in COLS[table]}
    con.execute(f"INSERT OR REPLACE INTO {table} ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))


def load(run: str, src: Path):
    q = json.loads((src / "qa_runs.json").read_text())
    put("deployments", {"action": "up", "started_at": q["run"]["started_at"], **q["deployment"]})
    put("qa_runs", q["run"])
    for s in q["steps"]:
        put("qa_steps", s)
    for c in q["checks"]:
        put("qa_checks", c)
    shutil.copytree(src, RUNS / run)


FIXTURES = sorted(p.name for p in FIX.iterdir() if re.match(r"^\d{8}T\d{6}Z$", p.name))
for r in FIXTURES:
    load(r, FIX / r)


# 합성 실행 — 조합 synth 라 픽스처 이력과 섞이지 않습니다.
def synth(run: str, tests: list, checks: list = (), transcript: list | None = None, combo: str = "synth"):
    d = RUNS / run
    d.mkdir(parents=True)
    start = f"{run[:4]}-{run[4:6]}-{run[6:8]}T{run[9:11]}:{run[11:13]}:{run[13:15]}.000Z"
    specs = []
    for title, status, steps, err, ann in tests:
        specs.append({"title": title, "file": "flow.spec.ts", "tests": [{"annotations": ann, "results": [{
            "status": status, "startTime": start, "duration": 1000, "attachments": [],
            "errors": [{"message": err}] if err else [],
            "steps": [{"title": t, "duration": 100, "category": "test.step", **({"error": {"message": e}} if e else {})} for t, e in steps]}]}]})
    (d / "result.json").write_text(json.dumps({"suites": [{"title": "flow.spec.ts", "specs": specs}], "stats": {}}))
    (d / "exit").write_text("1\n")
    dep = {"id": f"dep_{run}", "slot": 9, "action": "up", "status": "ok", "started_at": start}
    (d / "deploy.json").write_text(json.dumps({"run": run, "slot": "env-009", "deployment": dep}))
    if transcript is not None:
        (d / "transcript.json").write_text(json.dumps(transcript))
    put("deployments", dep)
    put("qa_runs", {"id": run, "slot": 9, "deployment_id": dep["id"], "combo": combo, "specs": "[]", "status": "fail", "exit_code": 1, "started_at": start})
    for name, verdict in checks:
        put("qa_checks", {"run_id": run, "name": name, "verdict": verdict, "summary": "{}"})


EXPECT = "Error: x\n\nexpect(received).toBe(expected)\n\nExpected: true\nReceived: false"
F1, F2 = "F1 대표 동선 1 — 프로젝트·노트·참여자·녹음", "F2 대표 동선 2 — 분석 이후"
synth("20260101T000001Z", [(F1, "failed", [("F1.1 프로젝트 생성", "Error: [업체] 화자가 둘로 갈리지 않았습니다\n\n" + EXPECT[9:])], None, [])])
synth("20260101T000002Z", [(F1, "failed", [("F1.1 프로젝트 생성", "Error: [입력] 보낸 본문에 질문이 없습니다\n\n" + EXPECT[9:])], None, [])])
synth("20260101T000003Z", [(F1, "failed", [("F1.1 프로젝트 생성", "TypeError: Cannot read properties of undefined (reading 'url')")], None, [])])
synth("20260101T000004Z", [(F1, "failed", [("F1.1 프로젝트 생성", EXPECT)], None, [])], checks=[("db-tasks:F1", "fail")])
LINES = [{"voice": "Yuna", "text": f"줄 {i}", "ratio": 0.2 if i == 6 else 1.0, "heard": i != 6, "label": "A", "match": ""} for i in range(1, 14)]
synth("20260101T000005Z", [(F1, "passed", [("F1.1 프로젝트 생성", None)], None, [])], checks=[("transcript", "fail")],
      transcript=[{"note": "N", "heard": 12, "total": 13, "mean": 0.9, "labeled": 12, "misassigned": 0, "voice_label": {}, "verdict": "fail", "reasons": ["들은 줄 12/13"], "lines": LINES}])
synth("20260101T000006Z", [(F1, "failed", [("F1.1 프로젝트 생성", EXPECT)], None, []),
                           (F2, "skipped", [], None, [{"type": "skip", "description": "F1 을 따름 — F1 이 노트를 못 만듦"}])])
# F3.2 가 판정을 못 해(긴 답 아님) F3.3·F3.4 를 건너뛴 통과 — 판정 불가를 통과로 읽지 않습니다.
F3 = "F3 채팅 이어받기 — 탭을 닫았다 열어도 그 턴을 이어 받는다"
synth("20260101T000007Z", [(F3, "passed", [("F3.1 긴 답을 부르는 질문", None), ("F3.2 답이 흐르는 도중", None), ("F3.5 턴이 끝난 뒤 다시 열어도 답 전체가 보인다", None)],
                            None, [{"type": "긴 답 아님", "description": "탭을 닫기 전에 답이 끝났습니다 — 이어받기 판정 불가"}])])
# 043522Z 에서 web 을 지정한 사본 — 지정한 SHA 는 stale 이 아닙니다(「옛 버전(지정)」 딱지만).
q = json.loads((FIX / "20260924T043522Z" / "qa_runs.json").read_text())
q["run"]["id"], q["deployment"]["id"] = "20260924T043523Z", "dep_REQWEB"
q["run"]["deployment_id"], q["deployment"]["req_web"] = "dep_REQWEB", q["deployment"]["act_web"]
q["steps"] = [{**s, "run_id": "20260924T043523Z"} for s in q["steps"]]
q["checks"] = []
tmpfix = TMP / "fx"
shutil.copytree(FIX / "20260924T043522Z", tmpfix)
(tmpfix / "qa_runs.json").write_text(json.dumps(q))
dj = json.loads((tmpfix / "deploy.json").read_text())
dj["deployment"]["req_web"] = dj["deployment"]["act_web"]
(tmpfix / "deploy.json").write_text(json.dumps(dj))
load("20260924T043523Z", tmpfix)
# LLM 업체 크레딧 소진 — 근거가 있을 때만 infra/vendor-credit. APIStatusError 만으로는 아님(키·모델·일시 오류일 수 있음).
API = "2026-01-01 00:00:01,000 [-,-] WARNING heymoa.infrastructure.agent.analysis.meeting  회의 영역 생성 실패: run_id=R error_type=APIStatusError where=x\n"
synth("20260101T000008Z", [(F2, "failed", [("F2.9 검토본", "Error: [업체] 검토본\n\n" + EXPECT[9:])], None, [])])
(RUNS / "20260101T000008Z" / "logs").mkdir()
(RUNS / "20260101T000008Z" / "logs" / "ai.log").write_text(API)                                     # 근거 없음 → vendor/quality 그대로
synth("20260101T000009Z", [(F2, "failed", [("F2.9 검토본", "Error: [업체] 검토본\n\n" + EXPECT[9:])], None, [])])
(RUNS / "20260101T000009Z" / "logs").mkdir()
(RUNS / "20260101T000009Z" / "logs" / "ai.log").write_text(API.replace("where=x", "where=x status_code=402 Insufficient credits"))   # 로그의 402
con.commit()

out = subprocess.run([sys.executable, report, "reclassify", "all"], env=ENV, capture_output=True, text=True)
assert out.returncode == 0, out.stdout + out.stderr


def why(ref: str, *extra: str, code: int = 0) -> str:
    p = subprocess.run([sys.executable, report, "why", ref, *extra], env=ENV, capture_output=True)
    assert p.returncode == code, (ref, p.returncode, p.stdout.decode(), p.stderr.decode())
    return p.stdout.decode()


def head(ref: str) -> str:
    return why(ref).splitlines()[0]


def size(ref: str, cap: int) -> str:
    t = why(ref)
    assert len(t.encode()) <= cap, (ref, len(t.encode()), t)   # wc -c 와 같은 값
    return t


DIG = lambda r: json.loads(sqlite3.connect(ENV["LAB_DB"]).execute("SELECT digest FROM qa_runs WHERE id = ?", (r,)).fetchone()[0])
CAUSE = lambda r: sqlite3.connect(ENV["LAB_DB"]).execute("SELECT cause FROM qa_runs WHERE id = ?", (r,)).fetchone()[0]

# 3절 기대 분류 표
assert "infra/cut 확정" in head("20260923T124813Z"), head("20260923T124813Z")
assert CAUSE("20260923T124813Z") == "infra/cut" and DIG("20260923T124813Z")["infra"] is True

t = size("20260925T025221Z#F1.1", 2048)
assert "infra/token 추정" in t.splitlines()[0], t
assert re.search(r"events\.jsonl:1 .*401.*/v1/users/me", t) and re.search(r"error:4 .*session=expired", t), t
assert "test/dependency" in head("20260925T025221Z#F2"), why("20260925T025221Z#F2")
assert CAUSE("20260925T025221Z") == "infra/token" and DIG("20260925T025221Z")["infra"] is False   # 추정은 카드 실패에 남습니다

t = size("20260924T043522Z#F1.8", 2048)
assert "infra/stale 추정" in t.splitlines()[0] and "(같은 묶음 F2.7)" in t.splitlines()[0], t
assert "pf:behind" in t and "e05ff05" in t and "8098ddd" in t, t
assert "infra/stale 추정" in head("20260924T043522Z#F2.7")
assert len(DIG("20260924T043522Z")["groups"]) == 1, DIG("20260924T043522Z")["groups"]
assert DIG("20260924T043522Z")["groups"][0]["key"] == "pf:behind web@e05ff05", DIG("20260924T043522Z")["groups"]
assert "infra/stale" not in why("20260924T043523Z#F1.8") and "product/assert" in head("20260924T043523Z#F1.8"), why("20260924T043523Z#F1.8")

t = size("20260923T130548Z#F2.8", 2048)
assert "product/assert 추정" in t.splitlines()[0], t
assert "test/wait 추정" in why("20260923T131958Z#chk:transcript"), why("20260923T131958Z#chk:transcript")
assert CAUSE("20260923T131958Z") == "test/wait"

for r, ev in (("20260925T083534Z", "pf:token B 401"), ("20260925T082749Z", "pf:deploy dep_01M3BFN61RYMCQ7T2G5BTY70EF")):
    t = size(r, 2560)
    assert "infra/preflight 확정" in t.splitlines()[0] and ev in t, t
    assert DIG(r)["infra"] is True

# 20261007T120103Z: OpenRouter 크레딧 100.04/100 — 회의 분석·프로젝트 분석·채팅이 APIStatusError(로그에 402 글자는 없음, vendor.json 의 잔액이 근거)
for ref in ("20261007T120103Z#F2.9", "20261007T120103Z#F5.1", "20261007T120103Z#F2.6"):
    t = why(ref)
    assert "infra/vendor-credit 확정" in t.splitlines()[0], t
    assert "vendor.json" in t and "100.04" in t and "APIStatusError" in t, t
assert CAUSE("20261007T120103Z") == "infra/vendor-credit" and DIG("20261007T120103Z")["infra"] is True
assert "vendor/quality 확정" in head("20260101T000008Z#F2.9"), why("20260101T000008Z#F2.9")
assert "infra/vendor-credit 확정" in head("20260101T000009Z#F2.9"), why("20260101T000009Z#F2.9")
assert "vendor/quality 확정" in head("20260101T000001Z#F1.1")
assert "test/input 추정" in head("20260101T000002Z#F1.1")
assert "unknown" in head("20260101T000003Z#F1.1") and "report.md" in why("20260101T000003Z#F1.1")
assert "test/dependency 확정" in why("20260101T000004Z#chk:db-tasks:F1"), why("20260101T000004Z#chk:db-tasks:F1")
assert "vendor/quality 추정" in why("20260101T000005Z#chk:transcript"), why("20260101T000005Z#chk:transcript")
t = why("20260101T000006Z#F2")
assert "건너뜀" in t and "20260101T000006Z#F1.1" in t, t
assert [g["rule"] for g in DIG("20260101T000006Z")["groups"] if not g.get("skip")] == ["product/assert"], DIG("20260101T000006Z")["groups"]

# 실행 요약 상한 · 원인이 하나면 명령 한 번
for r in FIXTURES + ["20260101T000001Z", "20260101T000006Z"]:
    size(r, 2560)
t = size("20260924T043522Z", 2560)
assert "infra/stale" in t.splitlines()[0] and "# 20260924T043522Z#F1.8" in t and "다음" in t, t
assert "Page snapshot" not in t and "Instructions" not in t
assert why("20260923T233858Z").startswith("# 20260923T233858Z smoke 통과"), why("20260923T233858Z")

# ref 종류마다(1절 표)
assert re.match(r"F1 통과 · \d+초", head("20260923T233858Z#F1")), head("20260923T233858Z#F1")
assert re.match(r"F1\.8 통과 · \d+초", head("20260923T233858Z#F1.8")), head("20260923T233858Z#F1.8")
assert "obs:dup-task" in why("20260923T233858Z#obs:dup-task") and "연속" in why("20260923T233858Z#obs:dup-task")
assert "B 401" in why("20260925T083534Z#pf:token") and "막음" in why("20260925T083534Z#pf:token")
t = why("20260924T043522Z#F9.9", code=2)
assert "F1.8" in t and "F2.7" in t, t

# 꼬리말의 키마다 여는 명령이 성공합니다(dep·data·lab·base 는 살아 있는 관제 DB 로 — 읽기만)
foot = dict(kv.split("=", 1) for kv in why("20260924T043522Z#F1.8").splitlines()[-1].split())
assert set(foot) >= {"run", "env", "dep", "data", "combo", "step", "rule", "base", "lab", "open"}, foot
live = {k: v for k, v in os.environ.items() if k not in ("LAB_DB", "LAB_QA_RUNS", "LAB_QA_S3")}
opens = [["./lab", "db", "show", foot["dep"]], ["./lab", "db", "show", foot["data"]], ["./lab", "db", "show", foot["run"]],
         ["grep", "-n", foot["rule"], "qa/report.py"], ["git", "cat-file", "-e", foot["lab"] + "^{commit}"], ["./lab", "show", foot["env"][-1]]]
for c in opens:
    # run 은 픽스처 실행이라 관제 DB 에 없을 수 있습니다(옛 실행은 지워짐) — 시험 DB 로 엽니다.
    p = subprocess.run(c, cwd=ROOT, env=ENV if c[-1] == foot["run"] else live, capture_output=True)
    assert p.returncode == 0, (c, p.stdout[-300:], p.stderr[-300:])
assert why(f"{foot['run']}#{foot['step']}").startswith(f"# {foot['run']}#{foot['step']}")
assert why(foot["base"]).startswith(f"# {foot['base']} smoke 통과")
assert foot["open"] == f"https://lab.realillust.com/qa/run/{foot['run']}?at={foot['step']}", foot
# 관제는 Cloudflare Access 뒤라 신원 헤더가 있어야 답합니다 — 앞단이 붙이는 것과 같은 헤더로 박스 안에서 엽니다.
# 픽스처 실행은 관제 DB 에서 지워졌을 수 있어, 주소 꼴은 위에서 보고 여는 것은 관제의 최근 실행으로 봅니다.
alive = sqlite3.connect(ROOT / "platform" / "data" / "lab.db").execute("SELECT id FROM qa_runs WHERE id NOT LIKE 'q_%' ORDER BY id DESC").fetchone()[0]
for path in (f"/qa/run/{alive}?at={foot['step']}", f"/api/qa/run/{alive}", f"/qa?flow={foot['combo']}"):
    code = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", "cf-access-authenticated-user-email: test-report@lab.invalid",
                           f"http://127.0.0.1:7070{path}"], capture_output=True, text=True).stdout
    assert code == "200", (path, code)

# ── DB 판정(check.sh 가 부르는 report.py checks) ──────────────────────────────
# 233858Z(진짜 smoke 통과)의 db.txt 로 F1 판정, 065521Z(two-accounts 통과)에서 줄인 표로 S1·S4 판정을 봅니다. S1 표는 APP-694 흐름(A 중지 → B 종료)으로 고쳐 씀.
def checks(text, test):
    p = subprocess.run([sys.executable, str(report), "checks", test], input=text, capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    return {ln.split()[1]: ln.split()[2] for ln in p.stdout.splitlines() if ln.startswith("CHECK ")}

F1DB = (FIX / "20260923T233858Z" / "db.txt").read_text().split("######## ")[1]
# 화자 분리 — 원고는 목소리 셋. 참여자 수가 pyannote maxSpeakers 가 되므로(server forMeeting) 참여자 셋 · 성공 · 화자 셋이어야 합니다(20261007T125623Z S1·S4 는 2·2).
DIA = lambda pc, outcome, spk: f"== 화자 분리\n participant_count | outcome | speakers\n-------------------+---------+----------\n {pc} | {outcome} | {spk}\n(1 row)\n"
for t in ("F1", "S1", "S4"):
    assert checks(DIA(3, "SUCCEEDED", 3), t)[f"db-diarization:{t}"] == "pass", t
assert checks(DIA(2, "SUCCEEDED", 2), "S1")["db-diarization:S1"] == "fail"
assert checks(DIA(3, "SUCCEEDED", 2), "S4")["db-diarization:S4"] == "fail"
assert checks(DIA(3, "FAILED", 0), "F1")["db-diarization:F1"] == "fail"
assert checks("== 화자 분리 (x)\n participant_count | outcome | speakers\n-------------------+---------+----------\n(0 rows)\n", "S1")["db-diarization:S1"] == "fail"   # 잡이 없으면 통과가 아님
assert checks("", "S1")["db-diarization:S1"] == "skip"          # 표가 없는 옛 check.sh 출력은 판정 불가
EDITED = """
== F2.6 이 고친 할 일
      id       |                     content
---------------+-------------------------------------------------
 0RQ4FZZZZZZZZ | 출시 공지 초안을 수요일까지 작성해서 공유한다. (QA 수정)
(1 row)
"""
got = checks(F1DB + EDITED, "F1")
assert got.pop("db-diarization:F1") == "skip"   # 09-23 db.txt 에는 화자 분리 표가 없음(그 판정 전)
assert got == {"db-closed:F1": "pass", "db-segments:F1": "pass", "db-analysis-once:F1": "pass", "db-tasks:F1": "pass"}, got
assert checks(F1DB.replace("        1 |         1 | 2026-09-23 23:42:16", "        2 |         1 | 2026-09-23 23:42:16") + EDITED, "F1")["db-analysis-once:F1"] == "fail"
TWO = F1DB.replace("        1 |         1 | 2026-09-23 23:42:16", "        2 |         2 | 2026-09-23 23:42:16")
assert checks(TWO + "TWO_PHASE=true\n", "F1")["db-analysis-once:F1"] == "pass"       # two-phase: A·B 두 건
assert checks(F1DB + "TWO_PHASE=true\n", "F1")["db-analysis-once:F1"] == "fail"        # two-phase 인데 한 건이면 B 가 없음
assert checks(TWO + "TWO_PHASE=false\n", "F1")["db-analysis-once:F1"] == "fail"       # 꺼짐인데 두 건이면 중복
assert checks(F1DB + "TWO_PHASE=\n", "F1")["db-analysis-once:F1"] == "pass"
assert checks(TWO + "TWO_PHASE=?\n", "F1")["db-analysis-once:F1"] == "skip"
assert checks(F1DB + EDITED.replace(" (QA 수정)", ""), "F1")["db-tasks:F1"] == "fail"       # 고친 내용이 DB 에 안 들어감
assert checks(F1DB, "F1")["db-tasks:F1"] == "skip"                                          # F2.6 기록 없음
assert checks(F1DB.replace("COMMITTED |       4 | 3592960", "PENDING   |       4 | 3592960") + EDITED, "F1")["db-closed:F1"] == "fail"
assert checks(F1DB.replace("       34\n", "        0\n") + EDITED, "F1")["db-segments:F1"] == "fail"

S1DB = """== 노트
 meeting_status | recording_seal | audio_retained |    starter    |      meeting_started_at       |       meeting_ended_at
----------------+----------------+----------------+---------------+-------------------------------+-------------------------------
 ENDED          | COMPLETE       | t              | 0QA00000000A1 | 2026-09-25 15:55:51.782016+09 | 2026-09-25 15:56:29.634476+09
(1 row)

== 전사 세션 (note_offset_ms 가 앞 세션 뒤로 이어지는지 · end_reason · 소유자)
      id       |     owner     |  status   | end_reason | note_offset_ms | audio_s |          started_at           |           ended_at
---------------+---------------+-----------+------------+----------------+---------+-------------------------------+-------------------------------
 0RQHWKACHK4Q4 | 0QA00000000A1 | COMPLETED |            |              0 |    34.5 | 2026-09-25 15:55:51.782016+09 | 2026-09-25 15:56:29.636003+09
(1 row)

== 오디오 객체
    session    |   state   | objects |  bytes
---------------+-----------+---------+---------
 0RQHWKACHK4Q4 | COMMITTED |       2 | 1104000
(1 row)
"""
S4DB = """== 노트
 meeting_status | recording_seal | audio_retained |    starter    |      meeting_started_at       |       meeting_ended_at
----------------+----------------+----------------+---------------+-------------------------------+-------------------------------
 ENDED          | COMPLETE       | t              | 0QA00000000A1 | 2026-09-25 15:57:24.515001+09 | 2026-09-25 15:58:18.714359+09
(1 row)

== 전사 세션 (note_offset_ms 가 앞 세션 뒤로 이어지는지 · end_reason · 소유자)
      id       |     owner     |  status   | end_reason | note_offset_ms | audio_s |          started_at           |           ended_at
---------------+---------------+-----------+------------+----------------+---------+-------------------------------+-------------------------------
 0RQHWYP1HK4Q3 | 0QA00000000A1 | COMPLETED |            |              0 |    24.8 | 2026-09-25 15:57:24.515001+09 | 2026-09-25 15:57:50.686401+09
 0RQHX296HK4ZD | 0QA00000000B1 | COMPLETED |            |          26171 |    21.3 | 2026-09-25 15:57:53.609525+09 | 2026-09-25 15:58:16.726298+09
(2 rows)

== 오디오 객체
    session    |   state   | objects | bytes
---------------+-----------+---------+--------
 0RQHWYP1HK4Q3 | COMMITTED |       1 | 792960
 0RQHX296HK4ZD | COMMITTED |       1 | 682880
(2 rows)
"""
assert checks(S1DB, "S1") == {"db-closed:S1": "pass", "db-s1-end:S1": "pass", "db-diarization:S1": "skip"}, checks(S1DB, "S1")
# APP-694: 녹음 중엔 종료가 막혀 A 가 중지로 끝냅니다 — 세션 COMPLETED·end_reason 없음·seal COMPLETE.
assert checks(S1DB.replace("COMPLETE       |", "TRUNCATED      |"), "S1")["db-s1-end:S1"] == "fail"          # 끝까지 못 받음
assert checks(S1DB.replace("COMPLETED |            |", "INTERRUPTED | MEETING_ENDED |"), "S1")["db-s1-end:S1"] == "fail"  # 녹음 중 종료가 통과됨(옛 흐름)
assert checks(S1DB.replace("0QA00000000A1 | COMPLETED", "0QA00000000B1 | COMPLETED"), "S1")["db-s1-end:S1"] == "fail"  # A 세션 없음
assert checks(S4DB, "S4") == {"db-closed:S4": "pass", "db-s4-turns:S4": "pass", "db-diarization:S4": "skip"}, checks(S4DB, "S4")
assert checks(S4DB.replace("0QA00000000B1", "0QA00000000A1"), "S4")["db-s4-turns:S4"] == "fail"             # 교대 없음
assert checks(S4DB.replace("15:57:53.609525", "15:57:40.000000"), "S4")["db-s4-turns:S4"] == "fail"         # 시간이 겹침
assert checks(S4DB.replace("          26171 |", "              0 |"), "S4")["db-s4-turns:S4"] == "fail"    # 오프셋이 안 늘어남
assert checks(S4DB.replace("2026-09-25 15:58:16.726298+09", ""), "S4")["db-closed:S4"] == "fail"             # 열린 세션

# APP-760 D1 — 분석 전 노트 삭제 뒤 server(note_id 표 + notes) · ai(묘비 deleted_notes 빼고) · S3 notes/{id}/ 가 0. S3 를 못 읽으면(-1) 실패.
assert checks("== 삭제 뒤\nDELETED server=0 ai=0 s3=0\n", "D1") == {"db-deleted:D1": "pass"}, checks("== 삭제 뒤\nDELETED server=0 ai=0 s3=0\n", "D1")
for bad in ("server=3 ai=0 s3=0", "server=0 ai=2 s3=0", "server=0 ai=0 s3=10", "server=0 ai=0 s3=-1"):
    assert checks(f"DELETED {bad}\n", "D1") == {"db-deleted:D1": "fail"}, bad
assert checks("", "D1") == {"db-deleted:D1": "fail"}                                                         # 줄이 없으면 통과가 아님

# APP-760 db-drain — 이 실행에서 끝낸 회의 수 = 분석 종결(callback 저장) 수, 회의 분석 큐·DLQ 0, 밀린 아웃박스 PENDING 0.
def drain(text):
    p = subprocess.run([sys.executable, str(report), "drain"], input=text, capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    return [ln.split()[1:3] for ln in p.stdout.splitlines() if ln.startswith("CHECK ")]
OK = "DRAIN ended=5 done=5 queue=0/0 dlq=0/0 outbox=0\n"
assert drain(OK) == [["db-drain", "pass"]], drain(OK)
assert drain("DRAIN ended=0 done=0 queue=0/0 dlq=0/0 outbox=0\n") == [["db-drain", "pass"]]                  # 끝낸 회의 없음
for bad in ("ended=5 done=3", "queue=1/0", "queue=0/2", "dlq=1/0", "outbox=1", "queue=?/?"):
    k = bad.split("=")[0]
    t = re.sub(rf"{k}=\S+", bad, OK) if k != "ended" else OK.replace("ended=5 done=5", bad)
    assert drain(t) == [["db-drain", "fail"]], (bad, t, drain(t))
assert drain("") == [["db-drain", "fail"]]
# 판 시작 때 찍은 DRAIN0(앞 판 잔여) — DLQ 는 이번 판에 는 만큼만, 큐·아웃박스 잔여가 남아 있으면 판정 불가(skip)
B = "DRAIN0 queue=0/0 dlq=2/1 outbox=0\n"
assert drain(B + "DRAIN ended=5 done=5 queue=0/0 dlq=2/1 outbox=0\n") == [["db-drain", "pass"]]      # 앞 판 DLQ 3 은 이번 판 탓이 아님
assert drain(B + "DRAIN ended=5 done=5 queue=0/0 dlq=3/1 outbox=0\n") == [["db-drain", "fail"]]      # 이번 판에 DLQ 1 늘어남
R = "DRAIN0 queue=1/2 dlq=0/0 outbox=4\n"
assert drain(R + "DRAIN ended=5 done=5 queue=0/0 dlq=0/0 outbox=0\n") == [["db-drain", "pass"]]      # 잔여가 다 빠졌으면 판정
p = subprocess.run([sys.executable, str(report), "drain"], input=R + "DRAIN ended=5 done=4 queue=1/0 dlq=0/0 outbox=0\n", capture_output=True, text=True)
assert p.stdout.startswith("CHECK db-drain skip 판정 불가 · 앞 판 잔여 7"), p.stdout
assert drain("DRAIN0 queue=?/? dlq=0/0 outbox=0\n" + OK) == [["db-drain", "pass"]]                  # 시작 값을 못 읽어도 끝이 깨끗하면 통과
# 큐 넷(회의 분석 queue·프로젝트 분석 pqueue·ai aiqueue·발신 outqueue)과 각 DLQ — 이름이 dlq 로 끝나면 DLQ, 나머지 a/b 는 큐
ALL = "DRAIN ended=1 done=1 queue=0/0 dlq=0/0 pqueue=0/0 pdlq=0/0 aiqueue=0/0 aidlq=0/0 outqueue=0/0 outdlq=0/0 outbox=0\n"
assert drain(ALL) == [["db-drain", "pass"]], drain(ALL)
for bad in ("pqueue=1/0", "pdlq=0/1", "aiqueue=0/1", "outdlq=1/0", "pdlq=?/?"):
    assert drain(re.sub(rf"{bad.split('=')[0]}=\S+", bad, ALL)) == [["db-drain", "fail"]], bad
assert drain("DRAIN0 queue=0/0 dlq=0/0 pdlq=1/0 outbox=0\n" + ALL.replace("pdlq=0/0", "pdlq=1/0")) == [["db-drain", "pass"]]   # 앞 판 프로젝트 DLQ
p = subprocess.run([sys.executable, str(report), "drain"], input=ALL.replace("pdlq=0/0", "pdlq=2/0"), capture_output=True, text=True)
assert "프로젝트 분석 DLQ 2/0" in p.stdout, p.stdout

# 3단계 넘김 — 판정 불가 · token exp · 「다음」이 제자리 · reclassify 가 딱지도 새 규칙으로
t = why("20260101T000007Z#F3")
assert "판정 불가" in t and "긴 답 아님" in t, t
assert "판정 불가" in DIG("20260101T000007Z")["md"] and "판정 불가" in (RUNS / "20260101T000007Z" / "report.md").read_text()
t = why("20260925T025221Z#F1.1")
assert "exp 09-25 01:35 KST" in t and "시작 09-25 11:52 KST" in t and "만료" in t, t


def loops(ref, *extra):
    """「다음」이 방금 친 why 를 다시 가리키는가(더 들어가는 인자가 없음)."""
    t = why(ref, *extra)
    for m in re.finditer(r"^다음  \./lab qa why (.+)$", t, re.M):
        if set(m[1].split()) <= {ref, *extra}:
            return t
    return None


for ref, extra in (("20260101T000005Z#chk:transcript", ()), ("20260923T130548Z#F2.8", ("--full",)), ("20260101T000002Z#F1.1", ("--full",))):
    assert not loops(ref, *extra), loops(ref, *extra)
assert re.search(r"^다음  \./lab qa why 20260101T000002Z#F1\.1 --full$", why("20260101T000002Z#F1.1"), re.M)   # 한 걸음 더는 남습니다
assert "옛 버전(지정)" not in why("20260925T082749Z") and "web ↓2" in DIG("20260925T082749Z")["tags"], DIG("20260925T082749Z")["tags"]

# 7단계 넘김 — 152222Z 는 테스트 결함 둘(F2.6 로케이터 a155612, F3.4 타이밍 4efd9b4)로 실패했고, 같은 제품에서 테스트만 고친 153159Z 가 통과했습니다.
t = why("20260925T152222Z")
assert t.splitlines()[0].endswith("test/fixed 추정"), t
assert {DIG("20260925T152222Z")["units"][r]["rule"] for r in ("F2.6", "F3.4")} == {"test/fixed"}, DIG("20260925T152222Z")["units"]
assert CAUSE("20260925T152222Z") == "test/fixed"
t = why("20260925T152222Z#F2.6")
assert "20260925T153159Z" in t and "a155612" in t and "product/assert" not in t, t
out = subprocess.run([sys.executable, report, "reclassify", "--after", "20260925T153159Z"], env=ENV, capture_output=True, text=True)
assert out.returncode == 0 and [l.split()[0] for l in out.stdout.splitlines()] == ["20260925T152222Z"], out.stdout + out.stderr

# prune 이 원자료를 S3 로 보내고 digest·report 만 남긴 폴더는 원자료가 아닙니다 — 그걸로 다시 쓰면 막힘이 원인 없는 실패가 됐습니다(09-26 reclassify all).
stub = RUNS / "20260925T083534Z"
for f in stub.iterdir():
    if f.name not in ("digest.json", "report.md"):
        shutil.rmtree(f) if f.is_dir() else f.unlink()
(stub / "pruned.json").write_text("{}")
out = subprocess.run([sys.executable, report, "reclassify", "20260925T083534Z"], env=ENV, capture_output=True, text=True)
assert "원자료 없음" in out.stdout and CAUSE("20260925T083534Z") == "infra/preflight", (out.stdout, CAUSE("20260925T083534Z"))

shutil.rmtree(TMP)
