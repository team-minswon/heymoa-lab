#!/usr/bin/env python3
"""이 버전 조합이 **실제로 맞물리는가.**

각 저장소의 테스트는 자기 안에서만 초록입니다. 두 저장소의 계약이 어긋난 것은
**띄워서 한 번 돌려봐야** 보입니다 — 2026-09-15 에 그렇게 찾았습니다
(server 가 `/internal/v1/meeting-analyses` 를 부르는데 ai 는 `/internal/v1/analyses` 만 엽니다).

그때는 손으로 찾았고, 손으로 찾은 것은 **다시 안 찾아집니다.** 그래서 굳힙니다.

의존이 없습니다 — 표준 라이브러리만 씁니다.
"""

import base64, hashlib, hmac, json, os, struct, sys, time, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wsstomp import StompWs, WsError  # noqa: E402  의존 0. 같은 폴더의 것입니다

BASE = os.environ["SMOKE_BASE"]                       # 예: http://localhost:12101
AI_BASE = os.environ.get("SMOKE_AI_BASE", "")         # 예: http://localhost:12103
COOKIE = os.environ.get("SMOKE_COOKIE", "access_token")
# `application-local.yml` 의 값입니다. **운영에는 없는 길입니다** — 그쪽 시크릿은
# Secrets Manager 에 있어서 같은 수가 안 통합니다. 뒷문이 아니라 local 프로필의 성질입니다.
SECRET = os.environ.get(
    "SMOKE_TOKEN_SECRET", "access-token-jwt-secret-12345678901234567890-!@#$%^&*()"
)
USER_ID = os.environ.get("SMOKE_USER_ID", "0SMOKEUSER001")
# `application-local.yml` 의 값입니다. 내부 API 는 이게 없으면 **라우팅 전에 401** 이라
# 「경로가 있나」를 물을 수가 없습니다.
INTERNAL_TOKEN = os.environ.get("SMOKE_INTERNAL_TOKEN", "local-internal-api-token")

# **ai 가 server 를 부르는 경로.** 정본은 ai 저장소의
# `tests/unit/infrastructure/server/test_server_contract.py::CALLED_PATHS` 입니다.
# 🔴 **손으로 옮겨 적지 않습니다** — [L-62](결정사항.md#l-62) 가 「열거는 늘어나는 것을
#    못 따라간다」이고, 이 세션에 그 병을 다섯 번 밟았습니다. 있으면 **읽습니다.**
#    못 읽으면 **비웁니다**: 틀린 목록으로 초록을 내느니 **이 검사를 안 하는 편**이 낫습니다
#    (그리고 안 했다고 말합니다).
def _ai_calls() -> tuple:
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                     "..", "heymoa-ai", "tests", "unit", "infrastructure",
                     "server", "test_server_contract.py")
    try:
        src = open(f, encoding="utf-8").read()
    except OSError:
        return ()
    import re
    m = re.search(r"CALLED_PATHS\s*=\s*\(([^)]*)\)", src)
    return tuple(re.findall(r'"(/internal/[^"]+)"', m.group(1))) if m else ()


AI_CALLS = _ai_calls()

fails: list[str] = []


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def token() -> str:
    now = int(time.time())
    head = _b64(json.dumps({"alg": "HS256"}, separators=(",", ":")).encode())
    body = _b64(
        json.dumps(
            {"sub": USER_ID, "token_type": "access", "iat": now, "exp": now + 900},
            separators=(",", ":"),
        ).encode()
    )
    sig = _b64(hmac.new(SECRET.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest())
    return f"{head}.{body}.{sig}"


TOK = token()


def call(method: str, path: str, payload=None, *, want: tuple[int, ...], step: str):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        f"{BASE}{path}",
        data=data,
        method=method,
        headers={"Content-Type": "application/json", "Cookie": f"{COOKIE}={TOK}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            raw = res.read().decode()
            status, detail = res.status, ""
    except urllib.error.HTTPError as exc:
        status, raw, detail = exc.code, "", exc.read()[:120].decode(errors="replace")
    except Exception as exc:  # noqa: BLE001
        status, raw, detail = 0, "", f"{type(exc).__name__}"

    ok = status in want
    print(f"  {'✓' if ok else '✗'} {step:<30} {status} {detail}")
    if not ok:
        fails.append(f"{step} → {status} {detail}")
        return None
    return (json.loads(raw).get("data") if raw else None)


print(f"연기 검사 · {BASE}")
me = call("GET", "/v1/users/me", want=(200,), step="로그인 (직접 발행한 토큰)")
if me is None:
    # 사용자가 없으면 여기서 멈춥니다. `./lab smoke` 가 먼저 심습니다.
    print("\n✗ 사용자가 없거나 토큰이 안 맞습니다.")
    sys.exit(1)

ws = call("POST", "/v1/workspaces", {"name": "연기검사"}, want=(201,), step="워크스페이스")
wid = (ws or {}).get("workspaceId")
pid = nid = None
if wid:
    pr = call("POST", f"/v1/workspaces/{wid}/projects", {"name": "연기검사"},
              want=(201,), step="프로젝트")
    pid = (pr or {}).get("projectId")
if pid:
    nt = call("POST", f"/v1/projects/{pid}/notes", {"title": "연기검사 회의"},
              want=(201,), step="회의 노트")
    nid = (nt or {}).get("noteId")
sid = None
if nid:
    ses = call("POST", f"/v1/notes/{nid}/transcription-sessions", {},
               want=(201,), step="전사 세션")
    sid = (ses or {}).get("sessionId")

# ── 실시간 전사 구간 ────────────────────────────────────────────────────────
# **여기가 오래 빈 자리였습니다.** 위의 「전사 세션 201」은 DB 레코드일 뿐이고,
# 실제 경로는 브라우저가 STOMP 로 오디오를 흘릴 때 열립니다. 그 구간을 한 번도
# 안 지나서, 거기서 나는 실패는 전부 운영에서 처음 만났습니다 (L-44).
WS_URL = os.environ.get("SMOKE_WS", BASE.replace("http://", "ws://") + "/ws/transcriptions")
WEB_ORIGIN = os.environ.get("SMOKE_WEB_ORIGIN", "")
# 16kHz mono PCM16 한 덩이 = 0.1초. 소리는 안 중요합니다 -- 가짜는 세는 것으로 답합니다.
CHUNK = struct.pack("<h", 0) * 1600


def realtime(session_id: str) -> None:
    import uuid

    reply_id = str(uuid.uuid4())
    seen: set[str] = set()
    try:
        with StompWs(WS_URL, cookie=f"{COOKIE}={TOK}", origin=WEB_ORIGIN, timeout=8) as ws:
            headers = ws.connect()
            who = headers.get("user-name", "")
            ok = who == USER_ID
            print(f"  {'✓' if ok else '✗'} {'STOMP 연결 (쿠키 인증)':<30} {who or '익명'}")
            if not ok:
                fails.append("STOMP 가 쿠키로 사용자를 못 알아봤습니다")
                return

            ws.subscribe(f"/user/queue/transcription-sessions/{reply_id}/events")
            ws.send_stomp("SEND", {
                "destination": f"/app/transcription-sessions/{session_id}/connect",
                "reply-id": reply_id,
            })
            # **첫 메시지가 CONNECTED 라고 가정하면 안 됩니다.** 업체가 죽으면 서버가
            # CAPTURE_STATE 를 먼저 보내고, 그걸 「바인딩 실패」로 읽으면 진단이 틀립니다 --
            # 붙기는 붙었고 업체가 죽은 것입니다. 몇 통 훑어서 CONNECTED 를 찾습니다.
            before: list[str] = []
            kind = ""
            for _ in range(6):
                got = ws.recv_stomp("MESSAGE", tries=3)
                if got is StompWs.TIMEOUT or not got:
                    break
                body = ws.json_body(got[2]) or {}
                kind = body.get("type", "").upper()
                if kind == "CONNECTED":
                    break
                if kind:
                    before.append(kind)
                if kind == "ERROR":
                    break
            note = (" · 먼저 온 것: " + " ".join(before)) if before else ""
            ok = kind == "CONNECTED"
            print(f"  {'✓' if ok else '✗'} {'전사 세션 바인딩':<30} {kind or '무응답'}{note}")
            if not ok:
                fails.append(f"전사 세션에 못 붙었습니다: {kind or '무응답'}{note}")
                return

            # 오디오를 흘립니다. **좌표 둘이 다 있어야** 서버가 받습니다.
            for seq in range(12):
                ws.send_binary_stomp("SEND", {
                    "destination": f"/app/transcription-sessions/{session_id}/audio",
                    "chunkSeq": str(seq),
                    "captureSamples": str(seq * 1600),
                }, CHUNK)
            ws.send_stomp("SEND", {
                "destination": f"/app/transcription-sessions/{session_id}/stop",
                "content-type": "application/json",
            }, json.dumps({"finalChunkSeq": 11}).encode())

            timed_out = False
            for _ in range(40):
                got = ws.recv_stomp("MESSAGE", tries=3)
                if got is StompWs.TIMEOUT:
                    # **기다리다 끊은 것**입니다. 「안 왔다」로 세면 업체를 의심하게 됩니다.
                    timed_out = True
                    break
                if not got:
                    break
                kind = (ws.json_body(got[2]) or {}).get("type", "").upper()
                if kind:
                    seen.add(kind)
                if kind in ("COMPLETED", "ERROR"):
                    break
    except WsError as exc:
        print(f"  ✗ {'실시간 전사':<30} {exc}")
        fails.append(f"실시간 전사: {exc}")
        return

    # **여기가 이 구간의 값입니다.** 업체(가짜)까지 갔다 와야 나오는 것들입니다.
    want = {"ACK", "PARTIAL", "FINAL"}
    hit = want & seen
    label = " ".join(sorted(seen)) or "아무것도"
    if timed_out and not (want & seen):
        # 「안 왔다」가 아니라 **「기다리다 끊었다」**입니다. 원인이 다릅니다.
        print(f"  ✗ {'업체 왕복':<30} 기다리다 끊었습니다 — {label}")
        fails.append(
            "실시간 전사 응답을 기다리다 끊었습니다 — 업체가 아니라 **느린 것**일 수 있습니다"
            " (소켓 8초 · 서버 drain 상한 10초). 부하 중이면 다시 해보세요.")
    elif "ERROR" in seen:
        print(f"  ✗ {'업체 왕복':<30} ERROR — {label}")
        fails.append(f"실시간 전사가 ERROR 로 끝났습니다 ({label})")
    elif hit:
        print(f"  ✓ {'업체 왕복 (가짜 Soniox)':<30} {label}")
    else:
        print(f"  ✗ {'업체 왕복':<30} {label} 만 왔습니다")
        fails.append(f"오디오를 보냈는데 전사 응답이 없습니다 ({label})")


if sid:
    realtime(sid)

if nid:
    call("POST", f"/v1/notes/{nid}/meeting-end", {}, want=(204, 200), step="회의 종료")
    call("GET", f"/v1/notes/{nid}", want=(200,), step="노트 조회")

# ── server ↔ ai 가 실제로 맞물리나 ──────────────────────────────────────────
# **여기가 이 검사의 이유입니다.** 위까지는 server 혼자서도 통과합니다.
if AI_BASE and nid:
    print("  ─ server ↔ ai")
    try:
        with urllib.request.urlopen(f"{AI_BASE}/openapi.json", timeout=10) as res:
            ai_paths = set(json.load(res).get("paths", {}))
    except Exception as exc:  # noqa: BLE001
        ai_paths = set()
        fails.append(f"ai openapi 를 못 읽었습니다: {type(exc).__name__}")
        print(f"  ✗ {'ai 경로 목록':<30} {type(exc).__name__}")

    # ── 반대 방향도 봅니다 ──
    # 🔴 **여기가 오래 반쪽이었습니다.** server 가 부르는 것만 보고 **ai 가 부르는 것**은
    #    안 봤습니다. 그래서 `pro-47` 이 `callbacks/analyses` 를 지운 것을 못 잡았고,
    #    잡은 것은 ai 저장소의 테스트였습니다(L-77).
    #    경로가 있는지만 물어야 하므로 **그 라우트가 안 받는 메서드**를 던집니다 —
    #    없으면 404, 있으면 그 외(405 를 500 으로 감싸는 핸들러가 있습니다).
    #    id 자리는 아무 값이나 넣습니다: 디스패처가 핸들러보다 먼저 거절합니다.
    # 🔴 **기호와 판정이 같아야 합니다.** 처음엔 `·`(건너뜀)로 찍고 실패로 셌습니다 —
    #    화면은 「넘어감」, 종료코드는 「실패」. [L-73](결정사항.md#l-73) 이 금지한 어긋남입니다.
    if not AI_CALLS:
        print(f"  ✗ {'ai 가 부르는 경로':<30} 목록을 못 읽었습니다 — **이 방향은 안 봤습니다**")
        fails.append("ai 의 CALLED_PATHS 를 못 읽어 **반대 방향을 확인하지 못했습니다**"
                     " (heymoa-ai 저장소가 옆에 있어야 합니다).")
    for called in AI_CALLS:
        probe = called
        for ph in ("{noteId}", "{runId}", "{analysisId}", "{requestId}", "{chatId}"):
            probe = probe.replace(ph, "0PROBE")
        req = urllib.request.Request(
            f"{BASE}{probe}", method="DELETE",
            headers={"X-Internal-Token": INTERNAL_TOKEN})
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                code = res.status
        except urllib.error.HTTPError as exc:
            code = exc.code
        except Exception:  # noqa: BLE001
            code = 0
        if code == 404:
            print(f"  ✗ {'server 가 안 여는 경로':<30} {called}")
            fails.append(
                f"ai 가 부르는 경로를 server 가 안 엽니다: {called}"
                " — 이 조합으로 배포하면 **결과가 안 돌아옵니다.**")
        elif code == 0:
            print(f"  ✗ {'server 경로를 못 물어봤습니다':<30} {called}")
            fails.append(f"server 에 {called} 를 못 물어봤습니다 — **확인을 못 한 것입니다.**")
    # 🔴 **빈 목록에 초록을 주지 않습니다.** 예전에는 「✓ … 0개」를 찍었습니다 —
    #    **안 본 것을 봤다고** 말하는 꼴입니다(2026-09-15, 정본을 치워 보고 발견).
    if AI_CALLS and not any("ai 가 부르는 경로를 server" in f for f in fails):
        print(f"  ✓ {'server 가 ai 의 콜백을 엽니다':<30} {len(AI_CALLS)}개")

    # server 가 부르는 것. 계약(`docs/contracts/specs/openapi3-ai.yml`)이 정본입니다.
    needed = {"/internal/v1/meeting-analyses", "/internal/v1/analyses"}
    missing = needed - ai_paths
    if ai_paths:
        if missing:
            for path in sorted(missing):
                print(f"  ✗ {'ai 가 안 여는 경로':<30} {path}")
            fails.append(
                "server 가 부르는 경로를 ai 가 안 엽니다: "
                + ", ".join(sorted(missing))
                + " — 두 저장소의 버전이 어긋났습니다."
            )
        else:
            print(f"  ✓ {'ai 가 필요한 경로를 엽니다':<30} {len(needed)}개")

print()
if fails:
    print(f"✗ {len(fails)} 곳이 어긋납니다. 이 조합은 맞물리지 않습니다:")
    for line in fails:
        print(f"    · {line}")
    sys.exit(1)
print("✓ 이 조합은 회의 하나를 끝까지 돌립니다.")
