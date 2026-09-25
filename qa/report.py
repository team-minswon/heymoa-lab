#!/usr/bin/env python3
"""한 번의 실행을 report.md 한 장으로 — 단계 결과 · DB 판정 · 세 컨테이너 로그와 브라우저 이벤트를 시각순으로 · 사람이 할 일.

usage: python3 qa/report.py qa/runs/<ID> [NOTE_ID]
로그는 run.sh 가 --since 로 잘라 둔 logs/{server,ai,web}.log 입니다.
"""
import json
import re
import sys
from collections import Counter
from datetime import datetime
from difflib import SequenceMatcher
from pathlib import Path
from zoneinfo import ZoneInfo

run = Path(sys.argv[1])
note_ids = sys.argv[2].split() if len(sys.argv) > 2 else []
note_id = " ".join(note_ids)
out: list[str] = []
w = out.append

# ── 단계 ──────────────────────────────────────────────────────────────────
def walk(suite):
    for s in suite.get("suites", []):
        yield from walk(s)
    for spec in suite.get("specs", []):
        for t in spec.get("tests", []):
            for r in t.get("results", []):
                yield spec["title"], r

w(f"# QA 실행 {run.name}\n")
# 무엇 위에서 돌았나 — `labdb qa-start` 가 남긴 배포 스냅샷. SHA 는 요청이 아니라 컨테이너에서 읽은 것입니다.
dj = run / "deploy.json"
if dj.exists():
    d = json.loads(dj.read_text())
    dep, gen = d.get("deployment") or {}, d.get("data_generation") or {}
    sha = lambda k: (dep.get(f"act_{k}") or "—")[:12]
    w(f"| 환경 | 배포 | 데이터 세대 | server | ai | web |\n|---|---|---|---|---|---|")
    w(f"| {d.get('slot')} | `{dep.get('id')}` {dep.get('status')} | `{gen.get('id') or '—'}` | `{sha('server')}` | `{sha('ai')}` | `{sha('web')}` |\n")
    if dep.get("status") == "failed" or dep.get("note"):
        w(f"> 배포 메모: {dep.get('note')}\n")
# ── 관찰 ── 판정은 통과했어도 이상한 제품 현상. db.txt(check.sh 의 psql 표)에서 결정적으로 잡습니다.
def tables(text: str) -> dict[str, list[list[str]]]:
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

obs: list[dict] = []
if (run / "db.txt").exists():
    for block in (run / "db.txt").read_text().split("######## ")[1:]:
        t = tables(block)
        tasks = t.get("이 프로젝트의 할 일", [])
        # 화자에 참여자를 붙였는데도 담당이 그 라벨로 남은 할 일
        labels = {r[0] for r in t.get("화자", []) if len(r) > 1 and r[1]}
        raw = [r for r in tasks if len(r) > 1 and r[1] in labels]
        if raw:
            obs.append({"kind": "speaker-assignee", "text": f"담당이 화자 라벨({'·'.join(sorted({r[1] for r in raw}))})로 남은 할 일 {len(raw)}/{len(tasks)}"})
        # 본문이 거의 같은 할 일 쌍(content 는 check.sh 가 40자로 자른 것)
        body = [r[-1] for r in tasks]
        for i in range(len(body)):
            for j in range(i):
                if body[i] and SequenceMatcher(None, body[i], body[j]).ratio() >= 0.9:
                    obs.append({"kind": "dup-task", "text": f"같은 할 일이 두 번 — {body[i]}"})
                    break
obs = list({o["text"]: o for o in obs}.values())   # 노트 여럿이 같은 프로젝트면 같은 표가 되풀이됩니다
of = run / "observations.json"
if obs:
    of.write_text(json.dumps(obs, ensure_ascii=False, indent=1))
    w(f"## 관찰 {len(obs)}\n")
    w("\n".join(f"- {o['text']}" for o in obs) + "\n")
elif of.exists():
    of.unlink()

res = run / "result.json"
if res.exists():
    data = json.loads(res.read_text())
    for title, r in (x for s in data.get("suites", []) for x in walk(s)):
        mark = "✅" if r["status"] == "passed" else "❌"
        w(f"## {mark} {title} — {r['duration'] / 1000:.0f}초\n")
        w("| 단계 | 결과 | 초 |\n|---|---|---|")
        for st in r.get("steps", []):
            if st.get("category", "test.step") != "test.step" and "title" not in st:
                continue
            ok = "❌ " + st["error"]["message"].splitlines()[0][:120] if st.get("error") else "✅"
            w(f"| {st['title']} | {ok} | {st['duration'] / 1000:.0f} |")
        for e in r.get("errors", [])[:1]:
            w("\n```\n" + re.sub(r"\x1b\[[0-9;]*m", "", e.get("message", ""))[:1500] + "\n```")
        w("")

# ── DB ────────────────────────────────────────────────────────────────────
db = run / "db.txt"
if db.exists():
    w(f"## DB 판정 — 노트 `{note_id}`\n\n```\n{db.read_text()[:6000]}\n```\n")

# ── 종료 응답 = 갱신된 값인가 (APP-685 공백 2) ────────────────────────────
post, get = run / "end-post.json", run / "end-get.json"
if post.exists() and get.exists():
    p, g = json.loads(post.read_text()).get("body") or {}, json.loads(get.read_text()).get("body") or {}
    p = p.get("data", p) if isinstance(p, dict) else {}
    g = g.get("data", g) if isinstance(g, dict) else {}
    diff = [k for k in p if k in g and p[k] != g[k]]
    w("## 종료 POST 응답 vs 직후 GET\n")
    w(f"- 공통 필드 {len([k for k in p if k in g])}개 중 다른 값 **{len(diff)}개**" + (f": `{', '.join(diff)}`" if diff else ""))
    w(f"- POST 에만 있는 필드: `{', '.join(k for k in p if k not in g) or '없음'}`\n")

# ── 로그 + 브라우저 이벤트 타임라인 ──────────────────────────────────────
LEVEL = re.compile(r"\b(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|CRITICAL|FATAL)\b")
STAMP = re.compile(r"^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$")


def utc(ts: str) -> str:
    """UTC 시각을 밀리초 세 자리로. docker 는 소수부 끝 0 을 잘라 씁니다(`…:00.1Z`)."""
    m = STAMP.match(ts)
    return f"{m[1]}.{(m[2] or '').ljust(3, '0')[:3]}" if m else ts[:23]

counts: Counter = Counter()
lines: list[tuple[str, str, str]] = []
ids = set(note_ids)
for svc in ("server", "ai", "web"):
    f = run / "logs" / f"{svc}.log"
    if not f.exists():
        continue
    for raw in f.read_text(errors="replace").splitlines():
        ts, _, msg = raw.partition(" ")
        m = LEVEL.search(msg[:80])
        lvl = m.group(1) if m else ("ERROR" if re.search(r"error|exception|failed", msg, re.I) and svc == "web" else "INFO")
        lvl = "WARN" if lvl == "WARNING" else lvl
        if "health" in msg.lower():
            continue
        counts[(svc, lvl)] += 1
        if any(n in msg for n in note_ids):
            ids.update(re.findall(r"(?:sessionId|session_id|runId|run_key|run_id)=([0-9A-Z]{13})", msg))
        lines.append((utc(ts), svc, lvl + " " + msg))

w("## 로그 수준 집계\n\n| | " + " | ".join(("ERROR", "WARN", "INFO")) + " |\n|---|---|---|---|")
for svc in ("server", "ai", "web"):
    w(f"| {svc} | " + " | ".join(str(counts[(svc, l)]) for l in ("ERROR", "WARN", "INFO")) + " |")
w("\n`error_type=none` 같은 정상 필드를 세지 않도록 수준은 줄 머리의 레벨 토큰만 봅니다.\n")

ev = run / "events.jsonl"
for raw in (ev.read_text().splitlines() if ev.exists() else []):
    e = json.loads(raw)
    if e["kind"] in ("ws-open",):
        continue
    lines.append((utc(e["at"]), "browser", f"{e['kind'].upper()} " + json.dumps({k: v for k, v in e.items() if k not in ('at', 'kind')}, ensure_ascii=False)[:400]))

def keep(svc, msg):
    return svc == "browser" or msg.startswith(("ERROR", "WARN", "CRITICAL", "FATAL")) or any(i and i in msg for i in ids)

sel = sorted(x for x in lines if keep(x[1], x[2]))
w(f"## 타임라인 — 이 노트·세션·run 과 경고 이상 ({len(sel)}줄, 전체 {len(lines)}줄)\n\n```")
# 정렬은 위에서 UTC 로 끝났고, 보이는 시각만 KST 입니다. 3.9 의 fromisoformat 은 Z 를 못 읽습니다.
KST, day = ZoneInfo("Asia/Seoul"), None
for ts, svc, msg in sel[:600]:
    try:
        k = datetime.fromisoformat(ts + "+00:00").astimezone(KST)
        d, t = k.strftime("%m-%d"), k.strftime("%H:%M:%S.%f")[:-3]
        shown, day = (t if d == day else f"{d} {t}"), d
    except ValueError:
        shown = ts
    w(f"{shown} {svc:<7} {msg[:300]}")
if len(sel) > 600:
    w(f"... {len(sel) - 600}줄 더 — logs/ 원본을 보세요")
w("```\n")

# ── 전사 대조 ─────────────────────────────────────────────────────────────
tj = run / "transcript.json"
if tj.exists():
    for t in json.loads(tj.read_text()):
        mark = "✅" if t["verdict"] == "pass" else "❌"
        w(f"## {mark} 전사 대조 — 노트 {t['note']}\n")
        w(f"들은 줄 {t['heard']}/{t['total']} · 평균 닮음 {t['mean']:.2f} · 화자 {t['voice_label']} · 화자 틀린 줄 {t['misassigned']}/{t['labeled']}")
        if t["reasons"]:
            w("\n실패 사유: " + "; ".join(t["reasons"]))
        w("\n| # | 목소리 | 닮음 | 화자 | 원고 | 전사(정규화) |\n|---|---|---|---|---|---|")
        for i, r in enumerate(t["lines"], 1):
            w(f"| {i} | {r['voice']} | {r['ratio']:.2f} | {r['label'] or '-'} | {r['text'][:40]} | {r['match'][:40]} |")
        w("")

# ── 채팅 담당자 판정 ──────────────────────────────────────────────────────
for e in (json.loads(x) for x in (ev.read_text().splitlines() if ev.exists() else []) if '"chat-assignee"' in x):
    w(f"## {'✅' if e['verdict'] == 'pass' else '❌'} 채팅 담당자 판정\n")
    w(f"이름 {', '.join(e['names']) or '없음'} · 금지어 {', '.join(e['bad']) or '없음'} — 이름이 하나 이상이고 「확인되지 않」·「발화자」가 없으면 통과\n")
    w(f"범위 회의록 칩 {e.get('chips', '—')} · 보낸 noteIds {e.get('noteIds')}\n")
    w(f"- Q. {e['q']}\n- A. {e['a'][:600].replace(chr(10), ' ')}\n")

# ── 사람이 할 일 ─────────────────────────────────────────────────────────
chats = [json.loads(x) for x in (ev.read_text().splitlines() if ev.exists() else []) if '"kind": "chat"' in x or '"kind":"chat"' in x]
w("## 사람이 할 일\n")
w("기계가 판정하지 못하는 것만 남겼습니다. 순서대로 5~15분.\n")
w("1. **영상 훑기** — `pw/*/video.webm`. 녹음 중 화면 떨림·깜빡임, 종료 직후 상태 표시가 한 번에 바뀌는지")
w("2. **trace 로 실패 지점** — `npx playwright show-trace pw/*/trace.zip`. ❌ 단계가 있으면 그 직전 네트워크 탭")
w("3. **요약·할 일 품질** — 음성 원고(qa/audio/lines.txt)의 할 일 다섯(알림 문구 오늘 · 출시 공지 수요일 · 매뉴얼 금요일(대본이 「지훈 님」에게 맡김) · 부하 테스트 이번 주 · 간편 결제 목요일 판단)이 빠짐없이, 담당자와 함께 잡혔는지 위 DB 할 일 표와 대조")
w("4. **화자 분리** — 두 목소리(유나·리드)가 두 화자로 갈렸는지 `steps/*화자분리.png`")
if chats:
    w("5. **채팅 답변 판단** — 사실과 맞는지, 근거를 댔는지, 연속 질의에서 앞 맥락을 이었는지:")
    for c in chats:
        w(f"   - Q. {c['q']} (noteIds {len(c['noteIds']) if c.get('noteIds') is not None else '—'})\n     A. {c['a'][:300].replace(chr(10), ' ')}")
w("6. **Google 로그인 한 번** — 이 실행은 토큰을 직접 심었습니다. 운영 배포 전 실제 OAuth 동선은 손으로 한 번")
w("7. **경고 이상 로그** — 위 타임라인의 ERROR·WARN 중 원인을 모르는 것은 「무해」로 넘기지 말고 적어 두기")

(run / "report.md").write_text("\n".join(out) + "\n")
print(run / "report.md")
