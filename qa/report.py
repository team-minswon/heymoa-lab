#!/usr/bin/env python3
"""한 번의 실행을 report.md 한 장과 실패 요약(digest) 하나로. 요약을 읽는 쪽(why)도 여기 하나입니다.

usage: python3 qa/report.py qa/runs/<ID> [NOTE_ID...]      report.md · digest.json · digest.md · observations.json
       python3 qa/report.py checks <테스트 id> < psql 출력          DB 판정 CHECK 줄 (check.sh 가 부릅니다)
       python3 qa/report.py why <RUN>[#<ref>] [--log [N]] [--full]   읽기만 (./lab qa why)
       python3 qa/report.py why last [slot]
       python3 qa/report.py reclassify [<RUN>|all]          RULES 를 고친 뒤 옛 실행의 rule·cause·digest 를 다시 씀 (./lab qa reclassify)
       python3 qa/report.py reclassify --after <RUN>        그 통과보다 앞선, 제품이 같고 lab 이 다른 실패만 (run.sh 가 통과 뒤 부름 — test/fixed)
로그는 run.sh 가 --since 로 잘라 둔 logs/{server,ai,web}.log 입니다. 판정(checks)은 qa-finish 가 먼저 만든 것을 읽습니다.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = os.environ.get("LAB_DB") or str(ROOT / "platform" / "data" / "lab.db")
RUNS = Path(os.environ.get("LAB_QA_RUNS") or ROOT / "qa" / "runs")
S3 = os.environ.get("LAB_QA_S3", "s3://heymoa-lab/qa/runs")   # 비우면 S3 를 보지 않습니다(test_report.py)
OPEN = "https://lab.realillust.com/qa/run/"
KST = ZoneInfo("Asia/Seoul")
ANSI = re.compile(r"\x1b\[[0-9;]*m")
ID_RE = re.compile(r"^([A-Z]\d+(?:\.\d+)?) ")
ADDR = re.compile(r"^(\d{8}T\d{6}Z)(?:#([A-Z]\d+(?:\.\d+)?|chk:[a-z0-9-]+(?::[A-Z]\d+)?|obs:[a-z0-9-]+|pf:[a-z0-9-]+|usage))?$")
LEVEL = re.compile(r"\b(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|CRITICAL|FATAL)\b")
STAMP = re.compile(r"^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$")
BAD = ("WARN", "WARNING", "ERROR", "CRITICAL", "FATAL")

# ── 분류 규칙 ── 위에서부터 보고 처음 맞는 것(명세 3절). 모든 id 에 픽스처가 있습니다(qa/fixtures · test_report.py 합성).
# 새 규칙은 오분류 픽스처를 test_report.py 에서 먼저 빨갛게 본 뒤 새 id 로 더하고 `./lab qa reclassify all`.
RULES = [
    # 순서 id                 딱지    다음(문장틀)
    (1, "infra/cut",        "확정", "qa/run.sh {slot} {combo}"),                               # 124813Z
    (2, "infra/preflight",  "확정", "./lab qa preflight {slot}"),                              # 2단계 (a)·(f)
    (3, "infra/token",      None,   "./lab qa preflight {slot} && qa/run.sh {slot} {combo}"),  # 025221Z (확정은 401 시각 > 기록된 exp)
    (3.5, "infra/vendor-credit", "확정", "업체 크레딧 충전 뒤 qa/run.sh {slot} {combo}"),          # 20261007T120103Z (OpenRouter 100.04/100)
    (4, "test/dependency",  "확정", "./lab qa why {dep}"),                                     # 025221Z F2
    (5, "vendor/quality",   "확정", "./lab qa why {ref} --log"),                               # 합성 [업체]
    (6, "infra/stale",      "추정", "./lab up {slot} {svc}={dev} && qa/run.sh {slot} {combo}"), # 043522Z
    (7, "test/input",       "추정", "./lab qa why {ref} --full"),                              # 합성 [입력]
    (8, "test/fixed",       "추정", "git log -p {fix} -- qa/tests"),                             # 152222Z (뒤 통과 153159Z)
    (9, "product/assert",   "추정", "./lab qa why {ref} --full"),                              # 130548Z
    (10, "unknown",         None,   "report.md → npx playwright show-trace {trace}"),         # 합성 TypeError
    # 판정(chk)
    (11, "test/dependency", "확정", "./lab qa why {dep}"),                                     # 합성 F1 실패 + chk:db-tasks:F1
    (12, "test/wait",       "추정", "./lab db show {test}"),                                   # 131958Z 원고 끝 두 줄
    (13, "vendor/quality",  "추정", "./lab qa why {run}#F1.4 --log"),                          # 합성 가운데 줄
    (14, "product/assert",  "확정", "./lab db show {run}"),                                    # 합성 chk:db-tasks (4단계)
    (15, "product/assert",  "추정", "./lab qa why {run}#F2.8 --full"),                         # chk:chat-assignee
]
CHK_FROM = 11
INFRA_SURE = ("infra/cut", "infra/preflight", "infra/vendor-credit")
OLD_DEP = "이번 실행에서 동선 1 이 노트를 만들지 못했습니다"
# 테스트가 통과해도 판정을 못 한 단계가 있다는 annotation(flow.spec F3.2). 통과로 읽지 않게 보고서·digest 에 「판정 불가」로 올립니다.
UNDECIDED = ("긴 답 아님",)
PF_NEXT = {"pf:web": "docker logs heymoa-{env}-web-1 --tail 50", "pf:seed": "cat qa/runs/{run}/seed.log",
           "pf:token": "qa/seed.sh {slot} && ./lab qa preflight {slot}", "pf:deploy": "./lab deploys {slot}",
           "pf:keys": "./lab show {slot}", "pf:ses": "./lab safety {slot}", "pf:disk": "./lab db qa-prune --dry-run"}


def b(s: str) -> int:
    return len(s.encode())


def cap(s: str, n: int) -> str:
    """UTF-8 바이트 n 이하로(한글 3B). 자르면 끝에 …"""
    s = s.replace("\t", " ")
    if b(s) <= n:
        return s
    return s.encode()[: n - 3].decode("utf8", "ignore") + "…"


def clean(msg):
    return ANSI.sub("", msg).rstrip() if msg else None


def first_line(msg) -> str:
    return re.sub(r"^\w*Error: ", "", (msg or "").strip().split("\n")[0]).strip()


def ts(iso):
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00")) if iso else None
    except ValueError:
        return None


def kst(iso) -> str:
    t = ts(iso)
    return t.astimezone(KST).strftime("%m-%d %H:%M") if t else "—"


def utc(stamp: str) -> str:
    """UTC 시각을 밀리초 세 자리로. docker 는 소수부 끝 0 을 잘라 씁니다(`…:00.1Z`)."""
    m = STAMP.match(stamp)
    return f"{m[1]}.{(m[2] or '').ljust(3, '0')[:3]}" if m else stamp[:23]


def git(src, *args):
    try:
        p = subprocess.run(["git", "-C", str(src), *args], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return p.stdout.strip() if p.returncode == 0 else (False if p.returncode == 1 and args[0] == "merge-base" else None)


def is_anc(src, a, c):
    """a 가 c 의 조상(같으면 참)이면 True, 아니면 False, 모르면 None."""
    if not (src and a and c):
        return None
    r = git(src, "merge-base", "--is-ancestor", a, c)
    return True if r == "" else (False if r is False else None)


# ── 스펙의 id ── 옛 실행(id 없는 제목)은 지금 스펙에서 id 를 뗀 같은 제목으로 찾습니다(1단계 L-150).
STEP_RE = r'(?:test|step)\(\s*["\'`]([A-Z]\d+(?:\.\d+)?) ([^"\'`]+)["\'`]'


def spec_ids() -> dict:
    m = {}
    for f in sorted((ROOT / "qa" / "tests").glob("*.spec.ts")):
        for i, t in re.findall(STEP_RE, f.read_text()):
            m[t] = i
    return m


def past_titles() -> dict:
    """제목을 바꾸기 전 옛 실행(id 없는 제목)도 id 를 찾도록 스펙 이력의 제목까지 봅니다."""
    try:
        log = subprocess.run(["git", "-C", str(ROOT), "log", "-p", "--reverse", "--format=", "--", "qa/tests"],
                             capture_output=True, text=True, timeout=20).stdout
    except Exception:
        return {}
    return {t: i for i, t in re.findall(STEP_RE, log)}


SPEC = spec_ids()
TITLES = {**past_titles(), **SPEC}


def idof(title):
    m = ID_RE.match(title or "")
    if m:
        return m[1]
    if title in TITLES:
        return TITLES[title]
    m = re.match(r"^([A-Z]\d+) — ", title or "")   # 옛 S1 — …
    return m[1] if m else None


# ── DB (읽기만) ──────────────────────────────────────────────────────────────
def connect():
    if not Path(DB_PATH).exists():
        return None
    c = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    c.row_factory = sqlite3.Row
    return c


def infra_run(r) -> bool:
    """확정 인프라 실행 — 조합 카드·이력·새/알려진에서 뺍니다."""
    if r["status"] == "cut" or r["cause"] in INFRA_SURE:
        return True
    try:
        return bool(r["digest"] and json.loads(r["digest"]).get("infra"))
    except ValueError:
        return False


RUN_COLS = """r.*, d.req_server, d.req_ai, d.req_web, d.act_server, d.act_ai, d.act_web, d.config, d.lab_sha AS dep_lab, d.status AS dep_status
    FROM qa_runs r LEFT JOIN deployments d ON d.id = r.deployment_id"""


def run_row(con, rid):
    if not con:
        return None
    r = con.execute(f"SELECT {RUN_COLS} WHERE r.id = ?", (rid,)).fetchone()
    return dict(r) if r else None


def prior(con, R, limit=40):
    """같은 조합에서 이 실행보다 앞의 끝난 실행(최신 먼저)."""
    if not con or not R.row:
        return []
    rows = con.execute(f"SELECT {RUN_COLS} WHERE r.combo IS ? AND r.started_at < ? AND r.id <> ? AND r.status IN ('pass','fail','cut') "
                       "ORDER BY r.started_at DESC LIMIT ?", (R.row["combo"], R.row["started_at"], R.id, limit)).fetchall()
    return [dict(x) for x in rows]


# ── 실행 하나 ────────────────────────────────────────────────────────────────
class Run:
    def __init__(self, d: Path, rid: str | None = None, con=None):
        self.dir, self.id, self.con = d, rid or d.name, con
        self.row = run_row(con, self.id)
        rd = lambda f: json.loads((d / f).read_text()) if (d / f).exists() else None
        self.deploy = rd("deploy.json") or {}
        self.dep = self.deploy.get("deployment") or {}
        if self.row:   # DB 가 정본. 배포 행이 없으면 deploy.json
            for k in ("req_server", "req_ai", "req_web", "act_server", "act_ai", "act_web"):
                self.dep.setdefault(k, self.row.get(k))
        self.pf = rd("preflight.json")
        self.result = rd("result.json")
        self.transcript = rd("transcript.json")
        ex = (d / "exit").read_text().strip() if (d / "exit").exists() else ""
        self.exit = self.row["exit_code"] if self.row and self.row.get("exit_code") is not None else (int(ex) if ex.lstrip("-").isdigit() else None)
        self.status = (self.row or {}).get("status") or ("cut" if self.exit is None or self.exit >= 128 else "pass" if self.exit == 0 else "fail")
        self.combo = (self.row or {}).get("combo") or ""
        self.slot = (self.row or {}).get("slot") or int((re.search(r"\d+$", self.deploy.get("slot") or "") or ["0"])[0])
        self.env = f"env-{int(self.slot):03d}" if self.slot else self.deploy.get("slot", "")
        self.started = (self.row or {}).get("started_at")
        self.events = []
        if (d / "events.jsonl").exists():
            for n, raw in enumerate((d / "events.jsonl").read_text().splitlines(), 1):
                try:
                    self.events.append((n, json.loads(raw), raw))
                except ValueError:
                    pass
        self.checks = []
        if con and self.row:
            self.checks = [dict(x) for x in con.execute("SELECT name, verdict, summary FROM qa_checks WHERE run_id = ? AND name <> 'observations'", (self.id,))]
        elif (d / "checks.json").exists():
            self.checks = [c for c in json.loads((d / "checks.json").read_text()) if c["name"] != "observations"]
        self.tests = tests_of(self) if self.result else []
        retag(self)

    def pfitem(self, pid):
        return next((i for i in (self.pf or {}).get("items", []) if i["id"] == pid), None)

    def web_src(self):
        src = ((self.dep.get("images") or {}) if isinstance(self.dep.get("images"), dict) else {}).get("web", {}).get("src")
        for p in (src, ROOT.parent / "heymoa-web"):
            if p and Path(p).exists():
                return p
        return None


def retag(R: "Run"):
    """3단계 전 preflight.json 의 pf:behind web 딱지를 지금 규칙(L-154)으로 — 「지정」은 배포 시작 때 origin/dev 최신과 다른 SHA 만.
    그 실행들은 req 가 있으면 다 「옛 버전(지정)」이었습니다. 원자료 파일은 두고 digest(=why·화면)만 새 딱지로 씁니다.
    ponytail: web 만 다시 잽니다 — server·ai 는 ECR 올린 순서가 필요하고, 옛 실행에서 그 둘에 딱지가 붙은 적이 없습니다."""
    it = R.pfitem("pf:behind")
    w = ((it or {}).get("value") or {}).get("web") if isinstance((it or {}).get("value"), dict) else None
    if not w or "asked" in w:
        return
    at = R.dep.get("started_at")
    dev_at = git(R.web_src(), "rev-list", "-1", f"--before={at}", "origin/dev") if w.get("req") and at and R.web_src() else None
    w["asked"] = False if not w.get("req") else (w["req"] != dev_at) if dev_at else None
    w.pop("tag", None)
    if (w.get("dev") or 0) > 0 or w.get("older"):
        w["tag"] = "web 옛 버전(지정)" if w["asked"] is not False else f"web ↓{w['dev']}" if (w.get("dev") or 0) > 0 else "web 기준보다 옛것"
    tags = [x["tag"] for x in it["value"].values() if isinstance(x, dict) and x.get("tag")]
    it["tag"] = " · ".join(tags) or None
    it["ev"] = f"pf:behind {it['tag'] or '없음'}"


def rel(p):
    return re.sub(r"^.*?/runs/\d{8}T\d{6}Z/", "", p) if p else None


def plus(iso, ms):
    t = ts(iso)
    return (t + timedelta(milliseconds=ms or 0)).isoformat().replace("+00:00", "Z") if t else None


def tests_of(R: Run) -> list:
    """result.json → 테스트·단계. 단계 시각 창은 kit 의 step 줄(events), 없으면 테스트 시작 + 앞 단계 소요의 합(추정)."""
    win = {}
    for n, e, _ in R.events:
        if e.get("kind") == "step" and e.get("step"):
            w = win.setdefault((e.get("test"), e["step"]), {})
            w.setdefault(e.get("phase"), e["at"])
    out = []

    def walk(s):
        for x in s.get("suites", []):
            yield from walk(x)
        for sp in s.get("specs", []):
            for t in sp.get("tests", []):
                if t.get("results"):
                    yield sp, t, t["results"][-1]

    for s in R.result.get("suites", []):
        for sp, t, r in walk(s):
            tid = idof(sp["title"]) or sp["title"]
            cursor, steps = r.get("startTime"), []
            for i, st in enumerate(x for x in r.get("steps", []) if x.get("category", "test.step") == "test.step"):
                sid = idof(st["title"]) or f"{tid}.?{i}"
                w = win.get((tid, sid), {})
                t0 = w.get("start") or cursor
                t1 = w.get("end") or w.get("fail") or plus(t0, st.get("duration"))
                steps.append({"id": sid, "title": st["title"], "idx": i, "ms": st.get("duration"), "t0": t0, "t1": t1,
                              "tfail": w.get("fail") or t1, "est": not w, "err": clean((st.get("error") or {}).get("message"))})
                cursor = plus(cursor, st.get("duration"))
            ann = t.get("annotations", []) + r.get("annotations", [])
            loc = r.get("errorLocation") or {}
            out.append({"id": tid, "title": sp["title"], "status": r["status"], "start": r.get("startTime"), "ms": r.get("duration"),
                        "steps": steps, "err": clean("\n\n".join(e.get("message", "") for e in r.get("errors", []) if e.get("message"))) or None,
                        "loc": f"{re.sub(r'^/qa/', '', loc['file'])}:{loc.get('line')}" if loc.get("file") else None,
                        "skip": next((a.get("description") for a in ann if a.get("type") == "skip"), None),
                        "undecided": list(dict.fromkeys(f"{a['type']} — {a.get('description') or ''}".rstrip(" —") for a in ann if a.get("type") in UNDECIDED)),   # 테스트·결과 양쪽에 같은 것
                        "att": {a["name"]: rel(a.get("path")) for a in r.get("attachments", []) if a.get("path")}})
    return out


def test_events(R: Run, t: dict):
    """그 테스트의 이벤트. 옛 실행(test 칸 없음)은 테스트 시각 창으로."""
    t0, t1 = ts(t["start"]), ts(plus(t["start"], t["ms"]))
    for n, e, raw in R.events:
        if e.get("test") == t["id"] or ("test" not in e and t0 and t1 and ts(e.get("at")) and t0 <= ts(e["at"]) <= t1 + timedelta(seconds=2)):
            yield n, e, raw


# ── 뒤처짐(stale) ── 지정하지 않은 서비스가 기준 통과보다 옛것. 새 실행은 preflight.json 의 pf:behind 가 정본.
def stale(R: Run) -> list:
    out = []
    pf = R.pfitem("pf:behind")
    if pf and isinstance(pf.get("value"), dict):
        for svc, o in pf["value"].items():
            if o.get("asked", o.get("req") is not None) is False and o.get("older"):   # 지정한 SHA 는 stale 이 아니라 딱지(L-154)
                out.append({"svc": svc, "act": o["act"], "base": o.get("base"), "baseRun": o.get("baseRun"), "dev": o.get("dev"), "devsha": None})
        return out
    # 옛 실행(preflight.json 없음): 그 실행 시각으로 web 을 다시 잽니다.
    # ponytail: server·ai 는 옛 실행에서 다시 재지 않습니다(ECR 올린 시각) — preflight.json 이 있는 실행만. 옛 실행은 전부 server·ai 를 지정했습니다.
    act, src, req = R.dep.get("act_web"), R.web_src(), R.dep.get("req_web")
    if not act or not src:
        return out
    if req:   # 배포 시작 때의 dev 최신과 같으면 기본값(L-154), 다르거나 모르면 지정
        at = None
        try:
            at = R.con.execute("SELECT started_at FROM deployments WHERE id = ?", (R.dep.get("id") or R.row["deployment_id"],)).fetchone()[0]
        except (TypeError, AttributeError, sqlite3.Error):
            pass
        if not at or req != git(src, "rev-list", "-1", f"--before={at}", "origin/dev"):
            return out
    base = stale_base(R, src)
    if not base or base["act_web"] == act or is_anc(src, act, base["act_web"]) is not True:
        return out
    devsha = git(src, "rev-list", "-1", f"--before={R.started}", "origin/dev") if R.started else None
    n = git(src, "rev-list", "--count", f"{act}..{devsha}") if devsha else None
    out.append({"svc": "web", "act": act, "base": base["act_web"], "baseRun": base["id"], "dev": int(n) if n else None, "devsha": devsha})
    return out


def stale_base(R: Run, src):
    """stale 기준: 같은 조합·업체 모드의 마지막 통과 중 web 을 지정하지 않았거나 지정한 SHA 가 origin/dev 위의 커밋인 것.
    명세는 「req 가 NULL 인 통과」지만 지금까지 smoke 통과는 전부 web 을 지정했습니다(dev 커밋으로) — 앞선 브랜치를 지정한 통과만 뺍니다."""
    for p in prior(R.con, R):
        if p["status"] == "pass" and p["act_web"] and (not p["req_web"] or is_anc(src, p["req_web"], "origin/dev") is True):
            return p
    return None


# ── 실패 단위와 분류 ─────────────────────────────────────────────────────────
def unit_list(R: Run) -> list:
    """실패 한 건씩: 단계(에러가 있는 단계), 단계 없는 테스트 실패, 건너뜀(의존), 판정 실패, 막힘·끊김."""
    us = []
    if R.status == "cut" or (R.exit is not None and R.exit >= 128):
        return [{"ref": "", "kind": "run", "t": R.started, "msg": None}]
    if R.pf and R.pf.get("blocked"):
        return [{"ref": R.pf["blocked"][0], "kind": "pf", "t": R.pf.get("at"), "msg": None}]
    for t in R.tests:
        if t["status"] == "skipped":
            if (t["skip"] or "").startswith("F1 을 따름"):
                us.append({"ref": t["id"], "kind": "skip", "test": t, "t": t["start"], "msg": t["skip"]})
            continue
        if t["status"] == "passed":
            continue
        bad = [s for s in t["steps"] if s["err"]]
        for s in bad:
            us.append({"ref": s["id"], "kind": "step", "test": t, "step": s, "t": s["tfail"], "msg": s["err"]})
        if not bad:
            us.append({"ref": t["id"], "kind": "test", "test": t, "t": plus(t["start"], t["ms"]), "msg": t["err"]})
    for c in R.checks:
        if c["verdict"] == "fail":
            us.append({"ref": f"chk:{c['name']}", "kind": "chk", "chk": c, "t": "9999", "msg": None})
    return sorted(us, key=lambda u: (u["t"] or "", u["ref"]))


def evline(tag: str, text: str) -> str:
    return cap(f"{tag}  {text}", 200)


def hm(sec) -> str:
    h, m = divmod(int(abs(sec)) // 60, 60)
    return f"{h}시간 {m}분" if h else f"{m}분"


def token_exp(R: Run, who: str) -> tuple:
    """(exp ISO, 출처): 이 실행의 preflight.json → seed.log → qa/fixtures/<RUN>/token.json(옛 실행을 trace 에서 읽어 둔 것). 토큰 값은 어디에도 없습니다."""
    tok = ((R.pfitem("pf:token") or {}).get("value") or {}).get(who) or {}
    if tok.get("exp"):
        return tok["exp"], "pf:token"
    f = R.dir / "seed.log"
    m = re.search(rf"^exp {who}=(\S+)", f.read_text(errors="replace"), re.M) if f.exists() else None
    if m:
        return m[1], "seed.log"
    f = ROOT / "qa" / "fixtures" / R.id / "token.json"
    exp = (json.loads(f.read_text()).get(who) or {}).get("exp") if f.exists() else None
    return (exp, "fixtures/token.json") if exp else (None, None)


def lab_of(r) -> str:
    return ((r or {}).get("lab_sha") or (r or {}).get("dep_lab") or "").split("+")[0]


def fixed_later(R: Run, ref: str):
    """같은 조합·server·ai·web SHA 에서 qa/tests 가 바뀐 뒤 이 단계가 (판정 불가 없이) 통과한 첫 실행 → (RUN, lab, 고친 커밋들).
    제품이 같으니 달라진 것은 테스트뿐입니다. 한 번 통과는 흔들림일 수도 있어 추정입니다."""
    mine = lab_of(R.row)
    if not (R.con and mine and R.status == "fail"):
        return None
    for p in map(dict, R.con.execute(f"SELECT {RUN_COLS} WHERE r.combo IS ? AND r.started_at > ? AND r.status IN ('pass','fail') ORDER BY r.started_at",
                                     (R.row["combo"], R.row["started_at"]))):
        lab = lab_of(p)
        if (not lab or lab == mine or infra_run(p)
                or any(p[f"act_{s}"] != R.dep.get(f"act_{s}") for s in ("server", "ai", "web"))):
            continue
        st = R.con.execute("SELECT status FROM qa_steps WHERE run_id = ? AND step_id = ?", (p["id"], ref)).fetchone()
        try:
            und = ((json.loads(p["digest"] or "{}").get("tests") or {}).get(ref.split(".")[0]) or {}).get("undecided")
        except ValueError:
            und = None
        log = st and st[0] == "passed" and not und and git(ROOT, "log", "--format=%h %s", f"{mine}..{lab}", "--", "qa/tests")
        if log:
            return p["id"], lab, [cap(x, 150) for x in log.splitlines()]
    return None


CREDIT = re.compile(r"\b402\b|credit|insufficient|quota", re.I)


def credit_evidence(R: "Run") -> list | None:
    """크레딧 소진의 증거 줄(없으면 None). APIStatusError 만으로는 아닙니다 — 키·모델·일시 오류일 수 있습니다."""
    if hasattr(R, "_credit"):
        return R._credit
    R._credit = None
    f = R.dir / "logs" / "ai.log"
    lines = f.read_text(errors="replace").splitlines() if f.exists() else []
    api = [(n, ln) for n, ln in enumerate(lines, 1) if "APIStatusError" in ln]
    if api:
        hit = next(((n, ln) for n, ln in api if CREDIT.search(ln)), None)
        v = json.loads((R.dir / "vendor.json").read_text()).get("openrouter") if (R.dir / "vendor.json").exists() else None
        left = v and v.get("total_credits") is not None and v.get("total_usage") is not None and v["total_usage"] >= v["total_credits"]
        if hit or left:
            ev = [evline(f"logs/ai.log:{(hit or api[0])[0]}", (hit or api[0])[1][:200])]
            if left:
                ev.append(evline("vendor.json", f"openrouter 사용 {v['total_usage']:.2f} / 충전 {v['total_credits']:.2f}"))
            R._credit = ev + [evline("logs/ai.log", f"APIStatusError {len(api)}줄")]
    return R._credit


def classify(u: dict, R: Run, ctx: dict) -> dict:
    """처음 맞는 규칙 → {rule, sure, ev[], key, line}"""
    msg, one = u.get("msg") or "", first_line(u.get("msg"))
    err1 = [evline("error:1", one)] if one else []
    if u["kind"] == "run":
        why = (R.row or {}).get("note") or f"exit {R.exit}"
        return {"rule": "infra/cut", "sure": "확정", "ev": [evline("note", why)], "key": "cut", "line": f"실행이 끊김 — {why}"}
    if u["kind"] == "pf":
        it = R.pfitem(u["ref"]) or {}
        return {"rule": "infra/preflight", "sure": "확정", "ev": [evline(u["ref"], (it.get("ev") or "").replace(u["ref"] + " ", "", 1))],
                "key": it.get("ev") or u["ref"], "line": f"사전 점검에서 막힘 — {it.get('ev') or u['ref']}"}
    if u["kind"] == "chk":
        return classify_chk(u, R, ctx)
    t = u["test"]
    # 3 token
    hit = next(((n, e, raw) for n, e, raw in test_events(R, t) if e.get("kind") == "http" and e.get("status") == 401
                and re.search(r"/v1/(users/me|auth/refresh)", e.get("url", ""))), None)
    lines = msg.split("\n")
    exp_line = next((i for i, ln in enumerate(lines, 1) if "session=expired" in ln), None)
    if hit or exp_line:
        ev = ([evline(f"events.jsonl:{hit[0]}", hit[2])] if hit else []) + ([evline(f"error:{exp_line}", lines[exp_line - 1].strip())] if exp_line else [])
        who = (hit[1].get("who") if hit else None) or "A"
        exp, src = token_exp(R, who)
        # 확정은 이 실행의 사전 점검이 적은 exp 뒤의 401 만. 다른 출처의 exp 는 원인을 읽게 보여 주되 추정에 둡니다.
        sure = "확정" if hit and src == "pf:token" and ts(hit[1]["at"]) > ts(exp) else "추정"
        start = R.started or f"{R.id[:4]}-{R.id[4:6]}-{R.id[6:11]}:{R.id[11:13]}:{R.id[13:15]}Z"
        if exp:
            ev.append(evline(src, f"{who} exp {exp}"))
            gap = (ts(start) - ts(exp)).total_seconds()
            why = (f"토큰 exp {kst(exp)} KST · 실행 시작 {kst(start)} KST · "
                   + (f"시작이 exp 보다 {hm(gap)} 뒤 → 만료" if gap > 0 else f"exp 까지 {hm(gap)} 남음 → 만료 아님(서명·계정 쪽)"))
        else:
            why = f"exp 모름 · 실행 시작 {kst(start)} KST (seed 토큰 수명 12시간)"
        return {"rule": "infra/token", "sure": sure, "ev": ev, "key": f"token {who}",
                "line": f"{who} 계정 세션이 거부됨(401) — {why}"}
    # 3.5 LLM 업체 크레딧 소진 — ai 로그의 APIStatusError + (그 줄의 402·credit 글자 또는 run.sh 가 남긴 vendor.json 잔액 ≤ 0)
    cr = credit_evidence(R)
    if cr and u["kind"] in ("step", "test"):
        return {"rule": "infra/vendor-credit", "sure": "확정", "ev": cr + err1, "key": "vendor-credit",
                "line": f"LLM 업체 크레딧 소진 — 분석·채팅 호출이 APIStatusError · {one}"}
    # 4 dependency
    if u["kind"] == "skip" or OLD_DEP in msg:
        dep = ctx.get("f1") or f"{R.id}#F1"
        return {"rule": "test/dependency", "sure": "확정", "ev": [evline("skip" if u["kind"] == "skip" else "error:1", one or u["msg"])], "key": "dep",
                "line": f"건너뜀 — {dep} 를 따름", "dep": dep}
    # 5 [업체]
    if one.startswith("[업체]"):
        return {"rule": "vendor/quality", "sure": "확정", "ev": err1, "key": norm(one), "line": one}
    # 6 stale
    if ctx["stale"]:
        s = ctx["stale"][0]
        ev = [evline("pf:behind", f"{s['svc']} {s['act'][:7]} = {(s['base'] or '?')[:7]} 의 조상"
                     + (f" · dev {s['devsha'][:7]} 보다 {s['dev']} 뒤" if s.get("devsha") and s.get("dev") is not None
                        else f" · dev 보다 {s['dev']} 뒤" if s.get("dev") is not None else "") + f" · req_{s['svc']} 없음")] + err1
        return {"rule": "infra/stale", "sure": "추정", "ev": ev, "key": f"pf:behind {s['svc']}@{s['act'][:7]}", "svc": s["svc"],
                "line": f"지정 안 한 {s['svc']} {s['act'][:7]} 가 마지막 통과 {(s['base'] or '?')[:7]} 보다 옛 커밋 — 옛 {s['svc']} 위에서 돈 실행"}
    if one.startswith("[입력]"):
        return {"rule": "test/input", "sure": "추정", "ev": err1, "key": norm(one), "line": one}
    fx = fixed_later(R, u["ref"])
    if fx:
        run, lab, commits = fx
        ev = [evline("qa_steps", f"{run}#{u['ref']} 통과 · server·ai·web 같음 · lab {lab_of(R.row)[:7]}→{lab[:7]}")] + [evline("git", c) for c in commits[-2:]]
        return {"rule": "test/fixed", "sure": "추정", "ev": ev, "key": f"fixed {run}", "fix": f"{lab_of(R.row)[:7]}..{lab[:7]}",
                "line": f"같은 제품에서 테스트(qa/tests)만 고친 {run} 이 이 단계를 통과 — 테스트 결함으로 봄 · {one}"}
    if "expect(" in msg:
        return {"rule": "product/assert", "sure": "추정", "ev": err1, "key": norm(one), "line": one}
    return {"rule": "unknown", "sure": None, "ev": err1, "key": norm(one), "line": one or "에러 문구 없음"}


def classify_chk(u, R, ctx):
    c = u["chk"]
    name = c["name"]
    try:
        summ = json.loads(c["summary"]) if isinstance(c["summary"], str) else (c["summary"] or {})
    except ValueError:
        summ = {}
    bound = "F1" if name.startswith("transcript") else "F2" if name == "chat-assignee" else (re.search(r":([A-Z]\d+)$", name) or [None, None])[1]
    t = next((x for x in R.tests if x["id"] == bound), None)
    line = next((f"db.txt:{n}  {ln}" for n, ln in enumerate((R.dir / "db.txt").read_text().splitlines(), 1)
                 if ln.startswith(f"CHECK {name} ")), None) if (R.dir / "db.txt").exists() else None
    ev = [cap(line, 200)] if line else []
    if t and t["status"] != "passed":
        dep = ctx["first"].get(bound) or f"{R.id}#{bound}"
        return {"rule": "test/dependency", "sure": "확정", "ev": ev + [evline(bound, t["status"])], "key": f"chk-dep {bound}",
                "line": f"묶인 테스트 {bound} 가 {'건너뜀' if t['status'] == 'skipped' else '실패'} — {dep} 를 따름", "dep": dep}
    if name.startswith("transcript"):
        tj = next((x for x in (R.transcript or []) if len(R.transcript) == 1 or name.endswith(x.get("note", "?"))), None)
        rows = (tj or {}).get("lines", [])
        miss = [i for i, r in enumerate(rows, 1) if not r.get("heard", r.get("ratio", 0) >= 0.6)]
        tail = 0 < len(miss) < len(rows) and miss == list(range(len(rows) - len(miss) + 1, len(rows) + 1))   # 하나도 못 들었으면 대기 문제가 아닙니다
        what = f"빠진 줄 {'·'.join(map(str, miss))}/{len(rows)}" + (" (원고 끝)" if tail else "") if rows else "; ".join(summ.get("reasons") or [])
        ev.append(evline("transcript.json", what))
        if tail:
            return {"rule": "test/wait", "sure": "추정", "ev": ev, "key": "chk transcript tail", "line": f"전사 끝 줄이 안 들어옴 — 녹음 대기가 짧았을 수 있음 · {what}"}
        return {"rule": "vendor/quality", "sure": "추정", "ev": ev, "key": "chk transcript", "line": f"전사가 원고와 다름 — {what}"}
    if name.startswith("db-"):
        return {"rule": "product/assert", "sure": "확정", "ev": ev, "key": f"chk {name}", "line": f"DB 판정 {name} 실패" + (f" — {summ.get('line') if isinstance(summ, dict) else summ}" if summ else "")}
    if name == "chat-assignee":
        return {"rule": "product/assert", "sure": "추정", "ev": ev + [evline("chk", f"names={summ.get('names')} bad={summ.get('bad')}")],
                "key": "chk chat-assignee", "line": "채팅 답에 담당자 이름이 없음"}
    return {"rule": "unknown", "sure": None, "ev": ev, "key": f"chk {name}", "line": f"판정 {name} 실패"}


def norm(s: str) -> str:
    return re.sub(r"[0-9A-Z]{13}|\d+", "#", s)[:120]


# ── 이력 ─────────────────────────────────────────────────────────────────────
def history(R: Run, ref: str, rid: str, sure) -> tuple:
    """(새|알려진 N회째(처음 RUN)|처음, '✓✓✗') — 같은 조합·업체 모드, 확정 인프라 실행은 뺌."""
    runs = [p for p in prior(R.con, R) if p["status"] in ("pass", "fail") and not infra_run(p)]
    seen = []
    if runs:
        q = f"SELECT run_id, test, idx, title, step_id, status, rule FROM qa_steps WHERE run_id IN ({','.join('?' * len(runs))})"
        by = {}
        for s in R.con.execute(q, [p["id"] for p in runs]):
            sid = s["step_id"] or idof(s["title"] if s["idx"] >= 0 else s["test"])
            if sid == ref:
                by[s["run_id"]] = s
        seen = [(p["id"], by[p["id"]]) for p in runs if p["id"] in by]
    ok = lambda s: s["status"] in ("passed", "skipped")
    marks = "".join("✓" if ok(s) else "✗" for _, s in reversed(seen[:4])) + "✗"
    if not seen:
        return "처음", f"{ref} {marks}"
    n, first = 0, None
    for r, s in seen:
        if ok(s) or s["rule"] != rid:
            break
        n, first = n + 1, r
    return (f"알려진 {n + 1}회째(처음 {first})" if n else "새"), f"{ref} {marks}"


def compare(R: Run) -> str | None:
    base = next((p for p in prior(R.con, R) if p["status"] == "pass"), None)
    if not base:
        return None
    src, parts, same = R.web_src(), [f"마지막 통과 {base['id']}"], []
    for svc in ("web", "server", "ai"):
        a, c = base.get(f"act_{svc}"), R.dep.get(f"act_{svc}")
        if not (a and c) or a == c:
            same.append(svc)
            continue
        d = ""
        if svc == "web":
            fw, bw = is_anc(src, a, c), is_anc(src, c, a)
            d = " (앞으로)" if fw else " (뒤로)" if bw else " (갈라짐)" if fw is False and bw is False else ""
        parts.append(f"{svc} {a[:7]}→{c[:7]}{d}")
    if same:
        parts.append("·".join(same) + " 같음")
    parts.append("data " + ("같음" if base.get("data_gen_id") == (R.row or {}).get("data_gen_id") else "다름"))
    la, lb = (base.get("lab_sha") or base.get("dep_lab") or "")[:7], ((R.row or {}).get("lab_sha") or (R.row or {}).get("dep_lab") or "")[:7]
    if la and lb and la != lb:
        parts.append(f"lab {la}→{lb}")
    return " · ".join(parts)


# ── 단계 요약 필드 ───────────────────────────────────────────────────────────
def near(R: Run, t_iso):
    """실패 시각 ±5초의 브라우저 줄과 WARN 이상 로그 줄."""
    t = ts(t_iso)
    if not t:
        return [], []
    lo, hi = t - timedelta(seconds=5), t + timedelta(seconds=5)
    br = [evline(f"events.jsonl:{n}", raw) for n, e, raw in R.events
          if e.get("kind") in ("http", "console", "pageerror") and ts(e.get("at")) and lo <= ts(e["at"]) <= hi][:3]
    logs = []
    rng = {}
    if (R.dir / "logs" / "range.json").exists():   # 픽스처는 창만 떼어 둔 조각 — 원래 줄 번호로 적습니다
        rng = json.loads((R.dir / "logs" / "range.json").read_text()).get("files", {})
    for svc in ("server", "ai", "web"):
        f = R.dir / "logs" / f"{svc}.log"
        if not f.exists():
            continue
        off = ((rng.get(f"{svc}.log") or {}).get("first") or 1) - 1
        for n, raw in enumerate(f.read_text(errors="replace").splitlines(), 1):
            st, _, msg = raw.partition(" ")
            lt = ts(utc(st) + "Z") if STAMP.match(st) else None
            m = LEVEL.search(msg[:80])
            if lt and lo <= lt <= hi and m and m[1] in BAD:
                logs.append(evline(f"logs/{svc}.log:{n + off}", msg))
    return br, logs[:3]


def error_ctx(R: Run, u) -> tuple:
    """(오류 줄들, error-context 경로·바이트). Instructions·Page snapshot 은 싣지 않습니다(명세 2절)."""
    t = u.get("test") or {}
    p = (t.get("att") or {}).get("error-context")
    f = R.dir / p if p else None
    details, src = [], []
    if f and f.exists():
        txt = ANSI.sub("", f.read_text(errors="replace"))
        secs = {m[1]: m[2] for m in re.finditer(r"^# (.+?)\n(.*?)(?=^# |\Z)", txt, re.M | re.S)}
        details = [x for x in secs.get("Error details", "").replace("```", "").strip().split("\n")]
        s = secs.get("Test source", "").replace("```", "").split("\n")
        k = next((i for i, x in enumerate(s) if x.lstrip().startswith(">")), None)
        src = s[max(0, k - 2): k + 3] if k is not None else []
    one = first_line(u.get("msg"))
    if not details or (one and one not in "\n".join(details)):
        details = (u.get("msg") or "").split("\n")
    return [x for x in details + src if x.strip()], (p, f.stat().st_size if f and f.exists() else None)


def capture(R: Run, u) -> str | None:
    t = u.get("test") or {}
    cands = sorted(R.dir.glob(f"steps/{t.get('id')}-실패-*.aria.yml"))
    if not cands:   # 옛 이름(01-실패지점-A) — 실패한 테스트 순서와 같습니다
        old = sorted(R.dir.glob("steps/*실패지점*.aria.yml"))
        failed = [x["id"] for x in R.tests if x["status"] not in ("passed", "skipped")]
        if t.get("id") in failed and len(old) == len(failed):
            cands = [old[failed.index(t["id"])]]
    for c in cands:
        url = c.read_text(errors="replace").split("\n", 1)[0].lstrip("# ").strip()
        if url and url != "about:blank":
            return f"{url} · {c.relative_to(R.dir).as_posix().replace('.aria.yml', '.png')}"
    return None


def footer(R: Run, ref="", rid=None, base=None) -> str:
    d = R.dep
    kv = [("run", R.id), ("env", R.env), ("dep", d.get("id") or (R.row or {}).get("deployment_id")),
          ("data", (R.row or {}).get("data_gen_id") or (R.deploy.get("data_generation") or {}).get("id")), ("combo", R.combo),
          ("step", ref), ("rule", rid), ("base", base),
          ("lab", ((R.row or {}).get("lab_sha") or (R.row or {}).get("dep_lab") or d.get("lab_sha") or "")[:8] or None),
          ("open", OPEN + R.id + (f"?at={ref}" if ref else ""))]
    return cap(" ".join(f"{k}={v}" for k, v in kv if v), 400)


def fit(fields: list, budget: int) -> str:
    """넘치면 로그 → 브라우저 → 오류 → 화면·파일 순서로 줄을 뺍니다. 머리·한 줄·증거·다음·꼬리말은 자르지 않습니다."""
    fields = [[k, list(v)] for k, v in fields if v]
    text = lambda: "\n".join(x for _, v in fields for x in v) + "\n"
    for k in ("로그", "브라우저", "오류", "화면", "파일"):
        f = next((x for x in fields if x[0] == k), None)
        while f and f[1] and b(text()) > budget:
            f[1].pop()
    return text()


def label(pre: str, lines: list, each=200) -> list:
    return [cap((f"{pre}  " if i == 0 else "      ") + x if pre else x, each) for i, x in enumerate(lines)]


def unit_md(R: Run, u: dict, c: dict, ctx: dict, budget=2048, foot=True) -> str:
    ref = u["ref"]
    addr = f"{R.id}#{ref}" if ref else R.id
    verb = {"skip": "건너뜀", "pf": "막음", "run": "끊김"}.get(u["kind"], "실패")
    tag = f"{c['rule']} {c['sure']}" if c["sure"] else c["rule"]
    same = [r for r in c.get("group", []) if r != ref]
    head = f"# {addr} {verb} · {tag}" + (f" · {c['hist']}" if c.get("hist") else "") + (f"   (같은 묶음 {' '.join(same)})" if same else "")
    br, logs = near(R, u.get("t")) if u["kind"] in ("step", "test") else ([], [])
    br = [x for x in br if x.split("  ", 1)[0] not in {e.split("  ", 1)[0] for e in c["ev"]}]
    err, (ecp, ecb) = error_ctx(R, u) if u["kind"] in ("step", "test") else ([], (None, None))
    t = u.get("test") or {}
    loc = (u.get("step") or {}).get("loc") or t.get("loc")
    errl = [f"{loc}  {err[0]}" if loc and err else (err[0] if err else "")] + err[1:12] if err else []
    tot, ecap = 0, []
    for x in errl:
        x = cap(x, 200)
        if tot + b(x) > 800:
            break
        ecap.append(x)
        tot += b(x) + 1
    att = t.get("att") or {}
    files = [x for x in (att.get("trace"), f"{ecp} ({ecb}B)" if ecp and ecb else ecp, att.get("video")) if x]
    scr = capture(R, u) if u["kind"] in ("step", "test") else None
    nxt = next_cmd(R, u, c)
    fields = [("머리", [cap(head, 160)]), ("한줄", [cap(c["line"], 240)]), ("증거", label("증거", c["ev"][:3])),
              ("브라우저", label("브라우저", br[:3])), ("로그", label("로그", logs[:3])),
              ("이력", [cap(f"이력  {c['marks']}", 80)] if c.get("marks") else []), ("비교", [cap(f"비교  {ctx['cmp']}", 240)] if ctx.get("cmp") else []),
              ("오류", label("오류", ecap, 200)), ("화면", [cap(f"화면  {scr}", 160)] if scr else []),
              ("파일", [cap("파일  " + " · ".join(files), 200)] if files else []), ("다음", [cap(f"다음  {nxt}", 240)])]
    if foot:
        fields.append(("꼬리", ["--", footer(R, ref, c["rule"], ctx.get("base"))]))
    return fit(fields, budget)


def next_cmd(R: Run, u, c) -> str:
    """규칙 행의 문장틀에 슬롯·조합·SHA 를 채웁니다. 판정(chk)은 CHK_FROM 행부터, 나머지는 그 앞."""
    rows = [r for r in RULES if r[1] == c["rule"] and (r[0] >= CHK_FROM) == (u["kind"] == "chk")]
    tmpl = next((r for r in rows if r[2] in (None, c["sure"])), rows[0] if rows else next(r for r in RULES if r[1] == "unknown"))[3]
    tmpl = PF_NEXT.get(u["ref"], tmpl)
    trace = ((u.get("test") or {}).get("att") or {}).get("trace") or "pw/<테스트>/trace.zip"
    dev = None
    if c.get("svc") == "web":
        dev = git(R.web_src(), "rev-parse", "origin/dev") or "<origin/dev 40자>"
    return tmpl.format(slot=R.slot, combo=R.combo or "<조합>", env=R.env, run=R.id, ref=f"{R.id}#{u['ref']}", dep=c.get("dep", ""), fix=c.get("fix", ""),
                       trace=f"qa/runs/{R.id}/{trace}", svc=c.get("svc", "web"), dev=dev or "<SHA>",
                       test=("F1.4" if u["ref"].startswith("chk:transcript") else u["ref"]))


# ── digest ───────────────────────────────────────────────────────────────────
def digest(R: Run, obs: list) -> dict:
    ctx = {"stale": stale(R), "cmp": compare(R) if R.status in ("fail",) else None, "first": {}}
    base = next((p["id"] for p in prior(R.con, R) if p["status"] == "pass"), None)
    ctx["base"] = base
    us = unit_list(R)
    for u in us:
        if u.get("test") and u["kind"] != "skip":
            ctx["first"].setdefault(u["test"]["id"], f"{R.id}#{u['ref']}")
    ctx["f1"] = ctx["first"].get("F1")
    cls = []
    for u in us:
        c = classify(u, R, ctx)
        if u["kind"] in ("step", "test", "skip"):
            c["hist"], c["marks"] = history(R, u["ref"], c["rule"], c["sure"])
        cls.append(c)
    # 묶음: infra/* 는 규칙 + 증거 키, 나머지는 규칙 + 정규화한 메시지
    groups = []
    for u, c in zip(us, cls):
        key = (c["rule"], c["key"] if c["rule"].startswith("infra/") or u["kind"] == "chk" else c["key"])
        g = next((g for g in groups if (g["rule"], g["key"]) == key), None)
        if not g:
            g = {"rule": c["rule"], "sure": c["sure"], "key": c["key"], "refs": [], "line": c["line"], "skip": u["kind"] == "skip"}
            groups.append(g)
        g["refs"].append(u["ref"])
        c["group"] = g["refs"]
    # 통과한 실행에는 원인이 없습니다(실패한 판정은 머리에 이름만).
    real = [(u, c) for u, c in zip(us, cls) if u["kind"] != "skip" and R.status != "pass"]
    cu, cc = real[0] if real else (None, None)
    infra = bool(cc and (cc["rule"] in INFRA_SURE or (cc["rule"] == "infra/token" and cc["sure"] == "확정")))
    tags = [t for t in [(R.pfitem("pf:behind") or {}).get("tag"), (R.pfitem("pf:deploy") or {}).get("tag"), (R.pfitem("pf:disk") or {}).get("tag")] if t]
    units = {}
    for u, c in zip(us, cls):
        units[u["ref"]] = {"rule": c["rule"], "sure": c["sure"], "kind": u["kind"], "line": c["line"], "hist": c.get("hist"),
                           "md": unit_md(R, u, c, ctx), "t": u.get("t")}
    steps, tests, rows = {}, {}, []
    for t in R.tests:
        tests[t["id"]] = {"status": t["status"], "sec": round((t["ms"] or 0) / 1000), "skip": t["skip"], "title": t["title"],
                          "undecided": t["undecided"]}
        for s in t["steps"]:
            snap = next((e.get("file") for _, e, _ in R.events if e.get("kind") == "snap" and e.get("step") == s["id"]), None)
            steps[s["id"]] = {"status": "failed" if s["err"] else "passed", "sec": round((s["ms"] or 0) / 1000), "cap": snap,
                              "t0": s["t0"], "t1": s["t1"], "est": s["est"], "test": t["id"]}
    for u, c in zip(us, cls):
        if u.get("test"):
            rows.append({"test": u["test"]["title"], "idx": u["step"]["idx"] if u.get("step") else -1, "rule": c["rule"]})
            if u.get("step") and not any(r["test"] == u["test"]["title"] and r["idx"] == -1 for r in rows):
                rows.append({"test": u["test"]["title"], "idx": -1, "rule": c["rule"]})
    state = ("도는 중" if R.status in ("running", "starting") else "통과" if R.status == "pass"
             else "끊김" if R.status == "cut" else "인프라" if infra else "실패")
    d = {"v": 1, "run": R.id, "combo": R.combo, "env": R.env, "slot": R.slot, "status": R.status, "state": state,
         "cause": cc["rule"] if cc else None, "sure": cc["sure"] if cc else None, "infra": infra, "ref": cu["ref"] if cu else None,
         "tags": tags, "started": R.started,
         "ms": (R.row or {}).get("ms"), "groups": groups, "units": units, "tests": tests, "steps": steps, "rows": rows,
         "notrun": sorted(i for i in SPEC.values() if "." in i and i.split(".")[0] in tests and i not in steps),
         "checks": [{"name": c["name"], "verdict": c["verdict"]} for c in R.checks],
         "pf": [{k: i.get(k) for k in ("id", "block", "tag", "ev", "value")} for i in (R.pf or {}).get("items", [])],
         "obs": obs, "base": base, "usage": usage(R)}
    d["md"] = run_md(R, d, us, cls, ctx)
    return d


def run_md(R: Run, d: dict, us, cls, ctx) -> str:
    tail = [x for x in [usage_line(d.get("usage"))] if x] + ["--", footer(R, d["ref"] or "", d["cause"], ctx.get("base"))]
    und = [f"{k}({v['undecided'][0].split(' — ')[0]})" for k, v in d["tests"].items() if v.get("undecided")]
    extra = (f" · 판정 불가 {' '.join(und)}" if und else "") + (" · " + " · ".join(d["tags"]) if d["tags"] else "")
    if d["status"] == "pass":
        n = len(d["checks"])
        badc = [c["name"] for c in d["checks"] if c["verdict"] == "fail"]
        took = (f" · {round(d['ms'] / 60000)}분" if d["ms"] >= 60000 else f" · {round(d['ms'] / 1000)}초") if d.get("ms") else ""
        return "\n".join([cap(f"# {R.id} {R.combo} 통과 · 판정 {n}{took}" + (f" · 판정 실패 {' '.join(badc)}" if badc else "") + extra, 240)] + tail) + "\n"
    head = cap(f"# {R.id} {R.combo} {d['state']} · {d['cause'] or '원인 없음'}" + (f" {d['sure']}" if d["sure"] else "") + extra, 240)
    gl = [cap(f"{'건너뜀' if g['skip'] else '묶음'}  {g['rule']}{' ' + g['sure'] if g['sure'] and not g['skip'] else ''} · {' '.join(g['refs']) or '실행'} · {g['line']}", 240)
          for g in d["groups"] if not g["refs"][0].startswith("chk:")]
    ck = [cap(f"판정  {r} fail · {c['rule']}{' ' + c['sure'] if c['sure'] else ''} · {c['line']}", 200)
          for u, c in zip(us, cls) if u["kind"] == "chk" for r in [u["ref"]] if r != d["ref"]]
    fixed = "\n".join([head] + gl + ck + tail) + "\n"
    first = ""
    if d["ref"] is not None:
        u, c = next((u, c) for u, c in zip(us, cls) if u["ref"] == d["ref"])
        first = unit_md(R, u, c, ctx, budget=2560 - b(fixed), foot=False)
    return "\n".join([head] + gl) + "\n" + first + ("\n".join(ck) + "\n" if ck else "") + "\n".join(tail) + "\n"


# ── 관찰 ── 판정은 통과했어도 이상한 제품 현상. db.txt(check.sh 의 psql 표)에서 결정적으로 잡습니다.
def tables(text: str) -> dict:
    """`== 제목` 아래 첫 psql 표를 행 목록으로."""
    out, name, rows = {}, None, None
    for ln in text.splitlines():
        if ln.startswith("== "):
            name, rows = ln[3:].split(" (")[0].strip(), None
        elif name and rows is None and re.match(r"^-+(\+-+)*$", ln):
            rows = out.setdefault(name, [])
        elif rows is not None:
            if not ln.strip() or re.match(r"^\(\d+ rows?\)$", ln):
                name, rows = None, None
            else:
                rows.append([c.strip() for c in ln.split("|")])
    return out


# ── DB 판정 ── check.sh 가 자기 psql 출력(= db.txt 의 노트 한 칸)을 넘기면 `CHECK <이름>:<테스트> <pass|fail|skip> <요약>` 줄을 냅니다.
A_USER, B_USER = "0QA00000000A1", "0QA00000000B1"


def _ts(s: str) -> str:
    """같은 표 안의 시각끼리만 견줍니다(PGTZ 가 같음). 소수부 자릿수만 맞춥니다."""
    m = re.match(r"(\S+ [\d:]+)(?:\.(\d+))?", s)
    return f"{m[1]}.{(m[2] or '').ljust(6, '0')}" if m else ""


def db_checks(text: str, test: str) -> list:
    t = tables(text)
    note = (t.get("노트") or [[""] * 6])[0]
    ses = t.get("전사 세션", [])
    audio = {r[0]: r for r in t.get("오디오 객체", []) if len(r) >= 4 and r[1] == "COMMITTED" and r[3].isdigit() and int(r[3]) > 0}
    out = []

    def check(name, ok, summ):
        out.append((f"{name}:{test}", "pass" if ok else "fail", summ))

    if test == "D1":
        # APP-711: 분석 전 노트를 지우면 server(note_id 표 + notes) · ai(묘비 deleted_notes 빼고) · S3 notes/{id}/ 가 0. s3=-1 은 못 읽음.
        m = re.search(r"^DELETED server=(\d+) ai=(\d+) s3=(-?\d+)$", text, re.M)
        check("db-deleted", bool(m) and m.groups() == ("0", "0", "0"),
              f"server {m[1]} · ai {m[2]} · S3 {m[3]}" if m else "DELETED 줄 없음")
        return out
    open_ = [r[0] for r in ses if len(r) < 8 or not r[7]]
    need = [r[0] for r in ses if len(r) > 5 and float(r[5] or 0) > 0]
    check("db-closed", note[0] == "ENDED" and not open_ and all(i in audio for i in need),
          f"{note[0] or '노트 없음'} · 열린 세션 {len(open_)} · 오디오 {sum(i in audio for i in need)}/{len(need)}")
    if test in ("F1", "S1", "S4"):
        # 원고는 목소리 셋. 참여자 수가 pyannote maxSpeakers 가 됩니다(server DiarizeOptions.forMeeting) — 둘이면 셋째 목소리가 남에게 붙습니다.
        d = (t.get("화자 분리") or [[]])[0]
        pc, oc, spk = (d + ["", "", ""])[:3]
        if "== 화자 분리" not in text:
            out.append((f"db-diarization:{test}", "skip", "화자 분리 표 없음(옛 check.sh)"))
        else:
            check("db-diarization", (pc, oc, spk) == ("3", "SUCCEEDED", "3"),
                  f"참여자 {pc or '?'} · {oc or '잡 없음'} · 화자 {spk or '?'} (원고 목소리 3)")
    if test == "F1":
        seg = int(((t.get("전사 구간") or [["0"]])[0][0]) or 0)
        check("db-segments", seg > 0, f"전사 조각 {seg}")
        req = (t.get("분석 요청") or [["0", "0"]])[0]
        # two-phase(ANALYSIS_TWO_PHASE=true, 운영 모양)는 요청 A(SUMMARY_FIRST)·B(ITEM_ENRICHMENT) 두 건이 각각 콜백 한 번. 꺼짐은 한 건. check.sh 가 TWO_PHASE= 줄로 환경 값을 찍는다(줄이 없는 옛 db.txt 는 꺼짐).
        tp = (re.search(r"^TWO_PHASE=(\S*)$", text, re.M) or [None, "false"])[1].lower()
        want = ["2", "2"] if tp == "true" else ["1", "1"]
        if tp not in ("true", "false", ""):
            out.append(("db-analysis-once:F1", "skip", f"ANALYSIS_TWO_PHASE 를 못 읽음 · requests={req[0]} callbacks={req[1]}"))
        else:
            check("db-analysis-once", req[:2] == want, f"requests={req[0]} callbacks={req[1]} (기대 {want[0]} · two-phase {'켬' if tp == 'true' else '꺼짐'})")
        tasks, edited = t.get("이 프로젝트의 할 일", []), t.get("F2.6 이 고친 할 일")
        if edited is None:
            out.append(("db-tasks:F1", "skip", "F2.6 기록 없음"))
        else:
            got = edited[0][1] if edited else ""
            check("db-tasks", len(tasks) > 0 and "(QA 수정)" in got,
                  f"할 일 {len(tasks)} · 고친 할 일 {edited[0][0] if edited else '없음'} {'(QA 수정) 있음' if '(QA 수정)' in got else '(QA 수정) 없음'}")
    if test == "S1":
        # APP-694: 녹음 중엔 누구도 못 끝냅니다. A 가 중지(stop)로 세션을 닫으면 COMPLETED·end_reason 없음, 끝까지 받았으니 seal COMPLETE.
        a = [(r[2], r[3]) for r in ses if r[1] == A_USER]
        check("db-s1-end", bool(a) and all(x == ("COMPLETED", "") for x in a) and note[1] == "COMPLETE",
              f"A 세션 {','.join(st + '/' + (er or '-') for st, er in a) or '없음'} · seal {note[1]}")
    if test == "S4":
        owners = [r[1] for r in ses]
        turn = any(owners[i] == A_USER and owners[i + 1] == B_USER for i in range(len(owners) - 1))
        gap = all(ses[i][7] and _ts(ses[i][7]) <= _ts(ses[i + 1][6]) for i in range(len(ses) - 1))
        offs = [int(r[4] or 0) for r in ses]
        grow = all(offs[i] < offs[i + 1] for i in range(len(offs) - 1))
        who = "→".join("A" if o == A_USER else "B" if o == B_USER else "?" for o in owners)
        check("db-s4-turns", turn and gap and grow, f"소유 {who} · 겹침 {'없음' if gap else '있음'} · 오프셋 {'→'.join(map(str, offs))}")
    return out


QUEUES = {"queue": "회의 분석 큐", "dlq": "DLQ", "pqueue": "프로젝트 분석 큐", "pdlq": "프로젝트 분석 DLQ",
          "aiqueue": "ai 큐", "aidlq": "ai DLQ", "outqueue": "발신 큐", "outdlq": "발신 DLQ"}


def drain_check(text: str) -> tuple:
    """APP-752·756: 이 실행에서 끝낸 회의가 모두 분석 종결(callback 저장)까지 갔고, 큐·DLQ 와 밀린 아웃박스가 비었나.
    check.sh --drain 의 `DRAIN ended= done= queue=보임/안보임 dlq=… [pqueue=… pdlq=… aiqueue=… …] outbox=` 한 줄.
    이름이 dlq 로 끝나면 DLQ(이번 판에 는 만큼만), 나머지는 큐. 못 읽은 값(?)은 실패."""
    m = re.search(r"^DRAIN ended=(\d+) done=(\d+) (.*?) ?outbox=(\S+)$", text, re.M)
    if not m or "queue=" not in m.group(3):
        return "fail", "DRAIN 줄 없음"
    ended, done, mid, outbox = m.groups()
    pairs = lambda s: {k: (x, y) for k, x, y in re.findall(r"(\w+)=([^\s/]+)/(\S+)", s)}
    now = pairs(mid)
    # 판 시작 때의 DRAIN0: DLQ 는 쌓이기만 하니 이번 판에 는 것만, 큐·아웃박스 잔여는 빠지기 전엔 판정 불가.
    b = re.search(r"^DRAIN0 (.*?) ?outbox=(\S+)$", text, re.M)
    num = lambda v: int(v) if v.isdigit() else 0
    base = {k: num(x) + num(y) for k, (x, y) in pairs(b.group(1)).items()} if b else {}
    ok = ended == done and outbox == "0"
    for k, (x, y) in now.items():
        if not (x.isdigit() and y.isdigit()):
            ok = False
        elif k.endswith("dlq"):
            ok &= int(x) + int(y) - base.get(k, 0) <= 0
        else:
            ok &= int(x) + int(y) == 0
    left = sum(v for k, v in base.items() if not k.endswith("dlq")) + (num(b.group(2)) if b else 0)
    qs = " · ".join(f"{QUEUES.get(k, k)} {x}/{y}" + (f"(시작 {base[k]})" if k.endswith("dlq") and base.get(k) else "") for k, (x, y) in now.items())
    summary = f"종료 {ended} · 종결 {done} · {qs} · 아웃박스 PENDING {outbox}"
    if not ok and left:
        return "skip", f"판정 불가 · 앞 판 잔여 {left} · {summary}"
    return ("pass" if ok else "fail"), summary


# ── 업체 사용량 · 요금 ───────────────────────────────────────────────────────
# 이 실행의 로그(run.sh 가 시작 시각부터 뜬 logs/*.log)에서만 셉니다. 단가는 qa/prices.json 한 곳(출처·확인 날짜).
# 줄이 없으면 0 이 아니라 None 과 이유 — 측정 안 됨을 「안 씀」으로 읽지 않게.
def _kv(line: str, k: str) -> int:
    m = re.search(rf"\b{k}=(\d+)", line)
    return int(m.group(1)) if m else 0


def vendor_usage(server_log: str, ai_log: str, prices: dict, pyannote_model: str) -> dict:
    sl, al = server_log.splitlines(), ai_log.splitlines()
    # Soniox: 「전사 세션 완료 … audioBytes=」 — 서버가 받아 흘린 소리. 16kHz·16bit 모노 = 32,000 B/초.
    son = [_kv(l, "audioBytes") for l in sl if "전사 세션 완료:" in l]
    sec = round(sum(son) / 32000, 1) if son else None
    rate = (prices.get("soniox") or {}).get("usd_per_hour")
    soniox = {"sec": sec, "sessions": len(son), "usd": sec / 3600 * rate if sec is not None and rate else None,
              **({} if son else {"why": "server 로그에 「전사 세션 완료」 줄 없음"})}
    # pyannote: 「합본 준비 완료 … samples=」 — 업체에 보낸 합본(16kHz). 단가는 유로라 달러로 바꾸지 않습니다.
    jobs = [_kv(l, "samples") for l in sl if "합본 준비 완료:" in l]
    psec = round(sum(jobs) / 16000, 1) if jobs else None
    prate = ((prices.get("pyannote") or {}).get("eur_per_hour") or {}).get(pyannote_model)
    pyannote = {"sec": psec, "jobs": len(jobs), "model": pyannote_model, "eur": psec / 3600 * prate if psec is not None and prate else None,
                **({} if jobs else {"why": "server 로그에 「합본 준비 완료」 줄 없음"})}
    # LLM: 실시간 classifier(model_version 의 앞 두 칸) · 실행 지표(모델이 안 찍혀 정책 기본) · 임베딩(model=).
    models: dict = {}
    def add(model, inp, cr, cw, out, bad=0):
        x = models.setdefault(model, {"model": model, "calls": 0, "input": 0, "cache_read": 0, "cache_write": 0, "output": 0, "unreadable": 0})
        x["calls"] += 1; x["input"] += inp; x["cache_read"] += cr; x["cache_write"] += cw; x["output"] += out; x["unreadable"] += bad
    policy = (prices.get("policy_model") or {}).get("model", "?")
    for l in al:
        if "실시간 classifier 호출:" in l:
            mv = re.search(r"model_version=(\S+)", l)
            add("/".join((mv.group(1) if mv else "?").split("/")[:2]), _kv(l, "input_tokens"), _kv(l, "cache_read_tokens"),
                _kv(l, "cache_write_tokens"), _kv(l, "output_tokens"), int("usage_unreadable=True" in l))
        elif "실행 지표:" in l:
            add(policy, _kv(l, "prefill_tokens"), _kv(l, "cache_read_tokens"), _kv(l, "cache_write_tokens"), _kv(l, "output_tokens"),
                _kv(l, "unreadable_usage_calls"))
        elif "임베딩 호출:" in l:
            mm = re.search(r"model=(\S+)", l)
            add(mm.group(1) if mm else "?", _kv(l, "tokens"), 0, 0, 0)
    table = (prices.get("llm") or {}).get("models") or {}
    for x in models.values():
        pr = table.get(x["model"])
        # 입력 = 캐시 안 탄 것 + 캐시 읽기 + 캐시 쓰기. reasoning 은 output 에 들어 있습니다(OpenAI usage 규약) — 따로 안 더합니다.
        x["usd"] = None if not pr else (max(0, x["input"] - x["cache_read"] - x["cache_write"]) * pr.get("prompt", 0)
                                         + x["cache_read"] * pr.get("cache_read", pr.get("prompt", 0))
                                         + x["cache_write"] * pr.get("cache_write", pr.get("prompt", 0))
                                         + x["output"] * pr.get("completion", 0))
    ms = sorted(models.values(), key=lambda x: -x["calls"])
    llm = {"models": ms, "usd": sum(x["usd"] for x in ms if x["usd"] is not None) if ms else None,
           "unpriced": [x["model"] for x in ms if x["usd"] is None], **({} if ms else {"why": "ai 로그에 토큰 줄 없음"})}
    known = [v for v in (soniox["usd"], llm["usd"]) if v is not None]
    return {"soniox": soniox, "pyannote": pyannote, "llm": llm, "usd": sum(known) if known else None}


def usage(R: "Run") -> dict | None:
    """실행 폴더의 logs 로 vendor_usage. 로그가 없으면(prune·옛 실행) None."""
    lg = R.dir / "logs"
    if not (lg / "server.log").exists():
        return None
    rd = lambda f: (lg / f).read_text(errors="replace") if (lg / f).exists() else ""
    prices = json.loads((ROOT / "qa" / "prices.json").read_text())
    model = ((R.deploy.get("config") or {}).get("PYANNOTE_MODEL") or prices["pyannote"]["default_model"])
    return {**vendor_usage(rd("server.log"), rd("ai.log"), prices, model), "checked": prices.get("checked")}


def usage_line(u: dict | None) -> str | None:
    """why 머리 아래 한 줄. 자세히는 `./lab qa why <RUN>#usage`."""
    if not u:
        return None
    s, p, l = u["soniox"], u["pyannote"], u["llm"]
    part = lambda name, sec, money: f"{name} " + (f"{sec / 60:.1f}분{' ' + money if money else ''}" if sec is not None else "측정 안 됨")
    tok = sum(x["input"] + x["output"] for x in l["models"])
    return ("업체  " + part("Soniox", s["sec"], f"${s['usd']:.3f}" if s["usd"] is not None else "")
            + " · " + part("pyannote", p["sec"], f"€{p['eur']:.3f}" if p["eur"] is not None else "")
            + " · " + (f"LLM {tok:,}토큰 ${l['usd']:.3f}" + (" + 단가 미정" if l["unpriced"] else "") if l["models"] else "LLM 측정 안 됨")
            + " · #usage")


def usage_md(u: dict | None) -> list:
    if not u:
        return ["측정 안 됨 — 이 실행의 로그가 없습니다"]
    hr = lambda s: f"{s / 3600:.3f}시간({s:.0f}초)"
    s, p, l = u["soniox"], u["pyannote"], u["llm"]
    out = ["| 업체 | 사용량 | 요금 |", "|---|---|---|",
           f"| Soniox 실시간 | " + (f"{hr(s['sec'])} · 세션 {s['sessions']}" if s["sec"] is not None else f"측정 안 됨 — {s['why']}") + " | "
           + (f"${s['usd']:.4f}" if s["usd"] is not None else "단가 미정" if s["sec"] is not None else "—") + " |",
           f"| pyannote {p['model']} | " + (f"{hr(p['sec'])} · 작업 {p['jobs']}" if p["sec"] is not None else f"측정 안 됨 — {p['why']}") + " | "
           + (f"€{p['eur']:.4f}" if p["eur"] is not None else "단가 미정" if p["sec"] is not None else "—") + " |"]
    if not l["models"]:
        out.append(f"| LLM | 측정 안 됨 — {l['why']} | — |")
    for x in l["models"]:
        tok = f"호출 {x['calls']} · 입력 {x['input']:,}(캐시 읽기 {x['cache_read']:,}·쓰기 {x['cache_write']:,}) · 출력 {x['output']:,}"
        if x["unreadable"]:
            tok += f" · 사용량 못 읽음 {x['unreadable']}"
        out.append(f"| LLM {x['model']} | {tok} | " + (f"${x['usd']:.4f}" if x["usd"] is not None else "단가 미정") + " |")
    out.append("")
    out.append(f"달러 합 ${u['usd']:.4f} (Soniox + 단가 있는 LLM. pyannote 는 유로라 따로)" if u["usd"] is not None else "달러 합 — 측정 안 됨")
    out.append(f"단가 qa/prices.json · 확인 {u.get('checked') or '?'}")
    return out


def observations(R: Run) -> list:
    obs = []
    db = R.dir / "db.txt"
    if db.exists():
        for block in db.read_text().split("######## ")[1:]:
            tasks = tables(block).get("이 프로젝트의 할 일", [])
            # 담당 라벨(A·B)은 관찰하지 않습니다 — assignee_label 은 읽을 때 이름으로 바뀌는 라벨이라 오탐이었습니다(025638Z, 명세 7절).
            body = [r[-1] for r in tasks]
            for i in range(len(body)):
                for j in range(i):
                    if body[i] and SequenceMatcher(None, body[i], body[j]).ratio() >= 0.9:
                        obs.append({"kind": "dup-task", "text": f"같은 할 일이 두 번 — {body[i]}"})
                        break
    obs = list({o["text"]: o for o in obs}.values())   # 노트 여럿이 같은 프로젝트면 같은 표가 되풀이됩니다
    runs = [p for p in prior(R.con, R) if p["status"] in ("pass", "fail") and not infra_run(p)]
    for o in obs:
        o["id"], o["streak"] = f"obs:{o['kind']}", 1
        for p in runs:
            got = R.con.execute("SELECT summary FROM qa_checks WHERE run_id = ? AND name = 'observations'", (p["id"],)).fetchone()
            if not got or o["kind"] not in {i.get("kind") for i in json.loads(got[0]).get("items", [])}:
                break
            o["streak"] += 1
    return obs


# ── report.md ────────────────────────────────────────────────────────────────
def walk(suite):
    for s in suite.get("suites", []):
        yield from walk(s)
    for spec in suite.get("specs", []):
        for t in spec.get("tests", []):
            for r in t.get("results", []):
                yield spec["title"], r


def report_md(R: Run, note_ids: list, obs: list, dg: dict | None) -> str:
    run, out = R.dir, []
    w = out.append
    note_id = " ".join(note_ids)
    if dg:
        w("```\n" + dg["md"].rstrip() + "\n```\n")
    w(f"# QA 실행 {R.id}\n")
    # 무엇 위에서 돌았나 — `labdb qa-start` 가 남긴 배포 스냅샷. SHA 는 요청이 아니라 컨테이너에서 읽은 것입니다.
    if R.deploy:
        dep, gen = R.deploy.get("deployment") or {}, R.deploy.get("data_generation") or {}
        sha = lambda k: (dep.get(f"act_{k}") or "—")[:12]
        w("| 환경 | 배포 | 데이터 세대 | server | ai | web |\n|---|---|---|---|---|---|")
        w(f"| {R.deploy.get('slot')} | `{dep.get('id')}` {dep.get('status')} | `{gen.get('id') or '—'}` | `{sha('server')}` | `{sha('ai')}` | `{sha('web')}` |\n")
        if dep.get("status") == "failed" or dep.get("note"):
            w(f"> 배포 메모: {dep.get('note')}\n")
    if obs:
        w(f"## 관찰 {len(obs)}\n")
        w("\n".join(f"- `{o['id']}` {o['text']}" + (f" (연속 {o['streak']}회)" if o["streak"] > 1 else "") for o in obs) + "\n")
    if R.result:
        for title, r in (x for s in R.result.get("suites", []) for x in walk(s)):
            und = next((t["undecided"] for t in R.tests if t["title"] == title), [])
            mark = "⚠️" if und and r["status"] == "passed" else "✅" if r["status"] == "passed" else "⏭" if r["status"] == "skipped" else "❌"
            w(f"## {mark} {title} — {r['duration'] / 1000:.0f}초\n")
            for x in und:
                w(f"> 판정 불가 · {x}\n")
            w("| 단계 | 결과 | 초 |\n|---|---|---|")
            for st in r.get("steps", []):
                if st.get("category", "test.step") != "test.step" and "title" not in st:
                    continue
                ok = "❌ " + st["error"]["message"].splitlines()[0][:120] if st.get("error") else "✅"
                w(f"| {st['title']} | {ok} | {st['duration'] / 1000:.0f} |")
            for e in r.get("errors", [])[:1]:
                w("\n```\n" + ANSI.sub("", e.get("message", ""))[:1500] + "\n```")
            w("")

    db = run / "db.txt"
    if db.exists():
        w(f"## DB 판정 — 노트 `{note_id}`\n\n```\n{db.read_text()[:6000]}\n```\n")
    w("## 업체 사용량\n")
    w("\n".join(usage_md((dg or {}).get("usage") if dg else usage(R))) + "\n")

    post, get = run / "end-post.json", run / "end-get.json"
    if post.exists() and get.exists():
        p, g = json.loads(post.read_text()).get("body") or {}, json.loads(get.read_text()).get("body") or {}
        p = p.get("data", p) if isinstance(p, dict) else {}
        g = g.get("data", g) if isinstance(g, dict) else {}
        diff = [k for k in p if k in g and p[k] != g[k]]
        w("## 종료 POST 응답 vs 직후 GET\n")
        w(f"- 공통 필드 {len([k for k in p if k in g])}개 중 다른 값 **{len(diff)}개**" + (f": `{', '.join(diff)}`" if diff else ""))
        w(f"- POST 에만 있는 필드: `{', '.join(k for k in p if k not in g) or '없음'}`\n")

    counts: Counter = Counter()
    lines: list = []
    ids = set(note_ids)
    for svc in ("server", "ai", "web"):
        f = run / "logs" / f"{svc}.log"
        if not f.exists():
            continue
        for raw in f.read_text(errors="replace").splitlines():
            stamp, _, msg = raw.partition(" ")
            m = LEVEL.search(msg[:80])
            lvl = m.group(1) if m else ("ERROR" if re.search(r"error|exception|failed", msg, re.I) and svc == "web" else "INFO")
            lvl = "WARN" if lvl == "WARNING" else lvl
            if "health" in msg.lower():
                continue
            counts[(svc, lvl)] += 1
            if any(n in msg for n in note_ids):
                ids.update(re.findall(r"(?:sessionId|session_id|runId|run_key|run_id)=([0-9A-Z]{13})", msg))
            lines.append((utc(stamp), svc, lvl + " " + msg))

    w("## 로그 수준 집계\n\n| | " + " | ".join(("ERROR", "WARN", "INFO")) + " |\n|---|---|---|---|")
    for svc in ("server", "ai", "web"):
        w(f"| {svc} | " + " | ".join(str(counts[(svc, x)]) for x in ("ERROR", "WARN", "INFO")) + " |")
    w("\n`error_type=none` 같은 정상 필드를 세지 않도록 수준은 줄 머리의 레벨 토큰만 봅니다.\n")

    for _, e, _ in R.events:
        if e["kind"] in ("ws-open",):
            continue
        lines.append((utc(e["at"]), "browser", f"{e['kind'].upper()} " + json.dumps({k: v for k, v in e.items() if k not in ("at", "kind")}, ensure_ascii=False)[:400]))

    def keep(svc, msg):
        return svc == "browser" or msg.startswith(("ERROR", "WARN", "CRITICAL", "FATAL")) or any(i and i in msg for i in ids)

    sel = sorted(x for x in lines if keep(x[1], x[2]))
    w(f"## 타임라인 — 이 노트·세션·run 과 경고 이상 ({len(sel)}줄, 전체 {len(lines)}줄)\n\n```")
    # 정렬은 위에서 UTC 로 끝났고, 보이는 시각만 KST 입니다. 3.9 의 fromisoformat 은 Z 를 못 읽습니다.
    day = None
    for stamp, svc, msg in sel[:600]:
        try:
            k = datetime.fromisoformat(stamp + "+00:00").astimezone(KST)
            d, t = k.strftime("%m-%d"), k.strftime("%H:%M:%S.%f")[:-3]
            shown, day = (t if d == day else f"{d} {t}"), d
        except ValueError:
            shown = stamp
        w(f"{shown} {svc:<7} {msg[:300]}")
    if len(sel) > 600:
        w(f"... {len(sel) - 600}줄 더 — logs/ 원본을 보세요")
    w("```\n")

    for t in R.transcript or []:
        mark = "✅" if t["verdict"] == "pass" else "❌"
        w(f"## {mark} 전사 대조 — 노트 {t['note']}\n")
        w(f"들은 줄 {t['heard']}/{t['total']} · 평균 닮음 {t['mean']:.2f} · 화자 {t['voice_label']} · 화자 틀린 줄 {t['misassigned']}/{t['labeled']}")
        if t["reasons"]:
            w("\n실패 사유: " + "; ".join(t["reasons"]))
        w("\n| # | 목소리 | 닮음 | 화자 | 원고 | 전사(정규화) |\n|---|---|---|---|---|---|")
        for i, r in enumerate(t["lines"], 1):
            w(f"| {i} | {r['voice']} | {r['ratio']:.2f} | {r['label'] or '-'} | {r['text'][:40]} | {r['match'][:40]} |")
        w("")

    for e in (e for _, e, _ in R.events if e.get("kind") == "chat-assignee"):
        w(f"## {'✅' if e['verdict'] == 'pass' else '❌'} 채팅 담당자 판정\n")
        w(f"이름 {', '.join(e['names']) or '없음'} · 금지어 {', '.join(e['bad']) or '없음'} — 이름이 하나 이상이고 「확인되지 않」·「발화자」가 없으면 통과\n")
        w(f"범위 회의록 칩 {e.get('chips', '—')} · 보낸 noteIds {e.get('noteIds')}\n")
        w(f"- Q. {e['q']}\n- A. {e['a'][:600].replace(chr(10), ' ')}\n")

    chats = [e for _, e, _ in R.events if e.get("kind") == "chat"]
    w("## 사람이 할 일\n")
    w("기계가 판정하지 못하는 것만 남겼습니다. 순서대로 5~15분.\n")
    w("1. **영상 훑기** — `pw/*/video.webm`. 녹음 중 화면 떨림·깜빡임, 종료 직후 상태 표시가 한 번에 바뀌는지")
    w("2. **trace 로 실패 지점** — `npx playwright show-trace pw/*/trace.zip`. ❌ 단계가 있으면 그 직전 네트워크 탭")
    w("3. **요약·할 일 품질** — 음성 원고(실행 폴더 lines.txt = qa/audio/lines-v2.txt)의 할 일 다섯(알림 문구 오늘·지훈 · 출시 공지 수요일·서연 · 환불 화면 수요일·민수 · 부하 테스트 이번 주·민수 · 간편 결제 목요일 판단)이 빠짐없이, 담당자와 함께 잡혔는지 위 DB 할 일 표와 대조")
    w("4. **화자 분리** — 세 목소리(유나·리드·로코, 끼어드는 네 곳 포함)가 세 화자로 갈렸는지 `steps/*화자분리.png`")
    if chats:
        w("5. **채팅 답변 판단** — 사실과 맞는지, 근거를 댔는지, 연속 질의에서 앞 맥락을 이었는지:")
        for c in chats:
            w(f"   - Q. {c['q']} (noteIds {len(c['noteIds']) if c.get('noteIds') is not None else '—'})\n     A. {c['a'][:300].replace(chr(10), ' ')}")
    w("6. **Google 로그인 한 번** — 이 실행은 토큰을 직접 심었습니다. 운영 배포 전 실제 OAuth 동선은 손으로 한 번")
    w("7. **경고 이상 로그** — 위 타임라인의 ERROR·WARN 중 원인을 모르는 것은 「무해」로 넘기지 말고 적어 두기")
    return "\n".join(out) + "\n"


def notes_of(R: Run) -> list:
    return list(dict.fromkeys(re.sub(r"\?.*", "", e["url"]).rsplit("/", 1)[-1] for _, e, _ in R.events if e.get("kind") == "note" and e.get("url")))


def build(d: Path, rid=None, note_ids=None, con=None, write=True) -> dict:
    R = Run(d, rid, con)
    obs = observations(R)
    dg = digest(R, obs) if (R.row or R.result or R.pf) else None
    if write:
        of = d / "observations.json"
        if obs:
            of.write_text(json.dumps(obs, ensure_ascii=False, indent=1))
        elif of.exists():
            of.unlink()
        if dg:
            (d / "digest.json").write_text(json.dumps(dg, ensure_ascii=False))
            (d / "digest.md").write_text(dg["md"])
        (d / "report.md").write_text(report_md(R, note_ids if note_ids is not None else notes_of(R), obs, dg))
    return dg or {}


# ── 원자료: 로컬 → S3 ────────────────────────────────────────────────────────
def raw_dir(rid: str, only=None):
    """(폴더, 임시인가). 로컬에 없으면 S3 에서 작은 파일만(영상·trace·html·png 빼고) 받습니다.
    prune 이 남긴 digest·report·pruned.json 만 있는 폴더는 원자료가 아닙니다 — exit·result·preflight 중 하나가 있어야 로컬을 씁니다."""
    local = RUNS / rid
    if any((local / f).exists() for f in ("exit", "result.json", "preflight.json")):
        return local, False
    if not S3:
        return None, False
    tmp = Path(tempfile.mkdtemp(prefix=f"why-{rid}-"))
    args = ["aws", "s3", "cp", "--recursive", "--quiet", f"{S3}/{rid}/", str(tmp)]
    args += ["--exclude", "*"] + [x for p in only for x in ("--include", p)] if only else \
        ["--exclude", "*.webm", "--exclude", "*trace.zip", "--exclude", "html/*", "--exclude", "*.png"]
    subprocess.run(args, capture_output=True, timeout=120)
    if not any(tmp.rglob("*")):
        shutil.rmtree(tmp, ignore_errors=True)
        return None, False
    return tmp, True


# ── why (읽기만) ─────────────────────────────────────────────────────────────
def load_digest(con, rid: str):
    row = run_row(con, rid)
    if row and row.get("digest"):
        return json.loads(row["digest"]), row
    f = RUNS / rid / "digest.json"
    if f.exists():
        return json.loads(f.read_text()), row
    if S3:
        p = subprocess.run(["aws", "s3", "cp", f"{S3}/{rid}/digest.json", "-", "--quiet"], capture_output=True, text=True, timeout=60)
        if p.returncode == 0 and p.stdout.strip():
            return json.loads(p.stdout), row
    d, tmp = raw_dir(rid)
    if d is None and row and (row["status"] == "cut" or row.get("cause") == "infra/preflight"):
        d, tmp = Path(tempfile.mkdtemp(prefix=f"why-{rid}-")), True
    if d is None:
        return None, row
    try:
        return build(d, rid, con=con, write=False), row   # 그 자리에서 계산해 출력만
    finally:
        if tmp:
            shutil.rmtree(d, ignore_errors=True)


def render(dg: dict, ref: str | None) -> tuple:
    """(출력, exit)"""
    rid = dg["run"]
    if not ref:
        return dg["md"], 0
    u = dg["units"].get(ref)
    if u:
        return u["md"], 0
    if ref == "usage":
        return "\n".join(usage_md(dg.get("usage"))) + "\n", 0
    if ref in dg["tests"]:
        t = dg["tests"][ref]
        first = next((k for k in dg["units"] if dg["steps"].get(k, {}).get("test") == ref), None)
        if first:
            return dg["units"][first]["md"], 0
        if t["status"] == "skipped":
            return f"{ref} 건너뜀 · {t['skip'] or '사유 없음'}\n", 0
        und = "".join(f"\n판정 불가 · {x}" for x in t.get("undecided") or [])
        return f"{ref} {'통과' if t['status'] == 'passed' else t['status']} · {t['sec']}초{und}\n", 0
    if ref in dg["steps"]:
        s = dg["steps"][ref]
        return f"{ref} 통과 · {s['sec']}초" + (f" · {s['cap']}" if s.get("cap") else "") + "\n", 0
    if ref in dg.get("notrun", []):
        return f"{ref} 안 돎\n", 0
    if ref.startswith("chk:"):
        c = next((c for c in dg["checks"] if f"chk:{c['name']}" == ref), None)
        if c:
            return f"{ref} {c['verdict']}\n", 0
    if ref.startswith("obs:"):
        o = [o for o in dg.get("obs", []) if o["id"] == ref]
        if o:
            return "".join(f"{ref} {x['text']} · 연속 {x['streak']}회\n" for x in o), 0
    if ref.startswith("pf:"):
        i = next((i for i in dg.get("pf", []) if i["id"] == ref), None)
        if i:
            v = i.get("value")
            extra = " · " + " · ".join(f"{k} {x.get('status')} exp {x.get('exp')}" for k, x in v.items() if isinstance(x, dict) and "exp" in x) \
                if isinstance(v, dict) and ref == "pf:token" else ""
            return f"{ref} {'막음' if i['block'] else '딱지 ' + i['tag'] if i.get('tag') else '통과'} · {i['ev']}{extra}\n", 0
    refs = list(dg["units"]) + [f"chk:{c['name']}" for c in dg["checks"]] + [i["id"] for i in dg.get("pf", [])]
    return f"모르는 ref: {rid}#{ref}\n이 실행의 ref: {' '.join(r for r in dict.fromkeys(refs) if r) or '없음'}\n", 2


def extra_raw(dg, ref, n_log, full, con) -> str:
    rid = dg["run"]
    s = dg["steps"].get(ref) or {}
    d, tmp = raw_dir(rid, only=["logs/*", "pw/*/error-context.md", "result.json", "events.jsonl", "steps/*.aria.yml"])
    if d is None:
        row = con.execute("SELECT error FROM qa_steps WHERE run_id = ? AND (step_id = ? OR idx = -1) ORDER BY idx DESC LIMIT 1", (rid, ref)).fetchone() if con else None
        return "원자료 만료(로컬 20건·S3 7일)\n" + ((row[0] or "") + "\n" if row else "")
    out = []
    try:
        if n_log:
            t0, t1 = ts(s.get("t0")), ts(s.get("t1") or s.get("t0"))
            if t0 and t1:
                lo, hi = t0 - timedelta(seconds=5), t1 + timedelta(seconds=5)
                got = []
                for svc in ("server", "ai", "web"):
                    f = d / "logs" / f"{svc}.log"
                    for n, raw in enumerate(f.read_text(errors="replace").splitlines() if f.exists() else [], 1):
                        st, _, msg = raw.partition(" ")
                        lt = ts(utc(st) + "Z") if STAMP.match(st) else None
                        m = LEVEL.search(msg[:80])
                        if lt and lo <= lt <= hi and m and m[1] in BAD:
                            got.append((lt, cap(f"logs/{svc}.log:{n}  {msg}", 300)))
                tot = 0
                out.append(f"로그 {ref} 창 {kst(s.get('t0'))} ±5초" + (" (추정)" if s.get("est") else ""))
                for _, x in sorted(got)[:n_log]:
                    if tot + b(x) > 3000:
                        break
                    out.append(x)
                    tot += b(x) + 1
        if full:
            R = Run(d, rid, con)
            u = next((u for u in unit_list(R) if u["ref"] == ref), None)
            if u:
                err, _ = error_ctx(R, u)
                t = u.get("test") or {}
                p = (t.get("att") or {}).get("error-context")
                if p and (d / p).exists():
                    txt = ANSI.sub("", (d / p).read_text(errors="replace"))
                    secs = {m[1]: m[2] for m in re.finditer(r"^# (.+?)\n(.*?)(?=^# |\Z)", txt, re.M | re.S)}
                    src = secs.get("Test source", "").split("\n")
                    k = next((i for i, x in enumerate(src) if x.lstrip().startswith(">")), None)
                    out += ["# Error details", secs.get("Error details", "").strip()]
                    if k is not None:
                        out += ["# Test source ±5", *src[max(0, k - 5): k + 6]]
                else:
                    out += ["# Error details", *(u.get("msg") or "").split("\n")]
                scr = capture(R, u)
                if scr:
                    out.append(f"화면  {scr}")
    finally:
        if tmp:
            shutil.rmtree(d, ignore_errors=True)
    return "\n".join(out) + "\n"


def cmd_why(args) -> int:
    if not args:
        print("usage: ./lab qa why <RUN>[#<ref>] [--log [N]] [--full] | last [slot]")
        return 2
    con = connect()
    target = args[0]
    if target == "last":
        slot = args[1] if len(args) > 1 and args[1].isdigit() else None
        r = con.execute("SELECT id FROM qa_runs WHERE status IN ('fail','cut') AND (? IS NULL OR slot = ?) ORDER BY started_at DESC LIMIT 1",
                        (slot, slot)).fetchone() if con else None
        if not r:
            print("실패한 실행이 없습니다")
            return 1
        target = r[0]
    m = ADDR.match(target)
    if not m:
        print(f"식별자 모양이 아닙니다: {target}  (예: 20260924T043522Z · 20260924T043522Z#F1.8 · …#chk:transcript)")
        return 2
    rid, ref = m[1], m[2]
    row = run_row(con, rid)
    if row and row["status"] in ("running", "starting", "queued"):
        print(f"{rid} 도는 중 · 시작 {kst(row['started_at'])} KST")
        return 0
    dg, row = load_digest(con, rid)
    if not dg:
        print(f"{rid} — {'원자료 만료(로컬 20건·S3 7일)이고 DB 에 digest 가 없습니다' if row else '모르는 실행입니다'}")
        return 1
    text, code = render(dg, ref)
    # 「다음」은 한 걸음 더 들어가는 명령입니다. 방금 친 why 를 다시 가리키면(더할 인자가 없으면) 칸째 뺍니다.
    text = "".join(ln for ln in text.splitlines(True)
                   if not (m := re.match(r"다음  \./lab qa why (.+)$", ln.rstrip("\n"))) or not set(m[1].split()) <= {target, *args})
    sys.stdout.write(text)
    n_log = None
    if "--log" in args:
        k = args.index("--log")
        n_log = int(args[k + 1]) if k + 1 < len(args) and args[k + 1].isdigit() else 20
    if (n_log or "--full" in args) and code == 0:
        sys.stdout.write(extra_raw(dg, ref or dg.get("ref") or "", n_log, "--full" in args, con))
    return code


def cmd_reclassify(args) -> int:
    con = connect()
    if not con:
        print(f"관제 DB 가 없습니다: {DB_PATH}")
        return 1
    if args[:1] == ["--after"]:   # 통과한 실행이 앞 실패를 test/fixed 로 바꿀 수 있습니다(run.sh 가 통과 뒤 부름)
        a = run_row(con, args[1]) if len(args) > 1 else None
        ids = [r["id"] for r in map(dict, con.execute(f"SELECT {RUN_COLS} WHERE r.status = 'fail' AND r.combo IS ? AND r.started_at < ? ORDER BY r.started_at",
                                                      (a["combo"], a["started_at"])))
               if lab_of(r) != lab_of(a) and all(r[f"act_{s}"] == a[f"act_{s}"] for s in ("server", "ai", "web"))] if a else []
    else:
        ids = [args[0]] if args and args[0] != "all" else \
            [r[0] for r in con.execute("SELECT id FROM qa_runs WHERE status IN ('pass','fail','cut') ORDER BY started_at")]
    bad = 0
    for rid in ids:   # 앞 실행의 rule 을 뒤 실행의 새/알려진이 읽으므로 시각순입니다
        row = run_row(con, rid)
        d, tmp = raw_dir(rid)
        if d is None and row and row["status"] == "cut":   # 끊김은 행만으로 분류됩니다. 막힘은 preflight.json 이 없으면 그대로 둡니다
            d, tmp = Path(tempfile.mkdtemp(prefix=f"why-{rid}-")), True
        if d is None:
            print(f"{rid} 원자료 없음 — 그대로 둠")
            continue
        try:
            dg = build(d, rid, con=con, write=True)
            p = subprocess.run(["node", "--no-warnings", str(ROOT / "platform" / "labdb.mjs"), "qa-observe", rid, str(d)], capture_output=True, text=True)
            if p.returncode:
                bad += 1
                print(f"{rid} ✗ qa-observe {p.stderr.strip()[:200]}")
                continue
            print(f"{rid} {dg.get('state', '—')} {dg.get('cause') or ''} {dg.get('sure') or ''}".rstrip())
        finally:
            if tmp:
                shutil.rmtree(d, ignore_errors=True)
    return 1 if bad else 0


def main(argv) -> int:
    if argv and argv[0] == "why":
        return cmd_why(argv[1:])
    if argv and argv[0] == "reclassify":
        return cmd_reclassify(argv[1:])
    if argv and argv[0] == "checks":   # check.sh 가 부릅니다: psql 출력 → CHECK 줄
        for name, verdict, summ in db_checks(sys.stdin.read(), argv[1]):
            print(f"CHECK {name} {verdict} {summ}")
        return 0
    if argv and argv[0] == "drain":    # check.sh --drain 이 부릅니다. 기다리는 쪽이 pass 를 보고 멈추므로 exit 는 늘 0
        print("CHECK db-drain %s %s" % drain_check(sys.stdin.read()))
        return 0
    if not argv:
        print(__doc__)
        return 2
    d = Path(argv[0])
    notes = " ".join(argv[1:]).split() if len(argv) > 1 else None
    build(d, d.name if ADDR.match(d.name) else None, notes, connect(), write=True)
    print(d / "report.md")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
