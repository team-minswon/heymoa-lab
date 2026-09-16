"""가짜가 내는 서명이 **서버의 검증기를 실제로 통과하는지** 봅니다.

서명이 안 맞으면 401 이 되는데, 그때 워치독이 결과를 조회로 주워 와서 **아무 신호도 안
남습니다.** 그 조용한 실패를 여기서 먼저 밟습니다.

    uv run --with fastapi --with uvicorn --with httpx python check.py
"""

import base64
import hashlib
import hmac
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpx
import uvicorn

SECRET = "check-secret"
os.environ.update(WEBHOOK_SECRET=SECRET, DELAY_SECONDS="0.2", SPEAKERS="3")

import app as fake  # noqa: E402 — 환경변수를 먼저 세워야 모듈 상수가 그 값으로 잡힙니다

received: list[dict] = []


def verify(raw: str, signature: str, timestamp: str, now: float, tolerance: int = 900) -> bool:
    """PyannoteWebhookVerifier.kt 를 그대로 옮긴 것입니다."""
    try:
        value = int(timestamp)
    except ValueError:
        return False
    sent_at = value // 1000 if value > 100_000_000_000 else value
    if abs(int(now) - sent_at) > tolerance:
        return False

    expected = hmac.new(SECRET.encode(), f"v0:{timestamp}:{raw}".encode(), hashlib.sha256).digest()
    s = signature.strip()
    if len(s) == 64 and all(c in "0123456789abcdefABCDEF" for c in s):
        actual = bytes.fromhex(s)
    else:
        try:
            actual = base64.b64decode(s)
        except Exception:
            return False
    return hmac.compare_digest(expected, actual)


class Hook(BaseHTTPRequestHandler):
    def do_POST(self):  # noqa: N802
        raw = self.rfile.read(int(self.headers["Content-Length"])).decode()
        received.append({
            "raw": raw,
            "sig": self.headers.get("X-Signature"),
            "ts": self.headers.get("X-Request-Timestamp"),
        })
        self.send_response(200)
        self.end_headers()

    def log_message(self, *_):  # 조용히
        pass


def main() -> None:
    hook = HTTPServer(("127.0.0.1", 8298), Hook)
    threading.Thread(target=hook.serve_forever, daemon=True).start()

    server = uvicorn.Server(uvicorn.Config(fake.app, host="127.0.0.1", port=8299, log_level="error"))
    threading.Thread(target=server.run, daemon=True).start()
    for _ in range(100):
        try:
            httpx.get("http://127.0.0.1:8299/health", timeout=0.5)
            break
        except Exception:
            time.sleep(0.05)

    res = httpx.post(
        "http://127.0.0.1:8299/v1/diarize",
        json={"url": "https://example.invalid/presigned.flac", "webhook": "http://127.0.0.1:8298/hook"},
        timeout=5,
    )
    assert res.status_code == 200, res.status_code
    job_id = res.json()["jobId"]

    for _ in range(100):
        if received:
            break
        time.sleep(0.05)
    assert received, "webhook 이 안 왔습니다"

    got = received[0]
    assert verify(got["raw"], got["sig"], got["ts"], time.time()), "서명이 검증기를 통과하지 못합니다"

    # 업체 성질: hex 64자 · 밀리초 13자리. 여기가 어긋나면 정상 webhook 이 전부 401 이 됩니다.
    assert len(got["sig"]) == 64, got["sig"]
    assert len(got["ts"]) == 13, got["ts"]

    body = json.loads(got["raw"])
    assert body["jobId"] == job_id
    assert body["status"] == "succeeded"
    turns = body["output"]["diarization"]
    assert len(turns) == 6, turns  # SPEAKERS=3 → 3*2 구간
    assert {t["speaker"] for t in turns} == {"SPEAKER_00", "SPEAKER_01", "SPEAKER_02"}
    # 빈틈도 겹침도 없어야 합니다
    for a, b in zip(turns, turns[1:]):
        assert a["end"] == b["start"], (a, b)

    # 조회는 webhook 과 무관하게 전체를 갖고 있어야 합니다 (status_only·유실 경로의 복구선)
    fetched = httpx.get(f"http://127.0.0.1:8299/v1/jobs/{job_id}", timeout=5).json()
    assert fetched["output"]["diarization"] == turns

    # 밀리초를 초로 읽으면 서기 5138년이 되어 창 검사에 걸립니다 — 검증기가 그걸 가르는지
    assert not verify(got["raw"], got["sig"], "1", time.time()), "옛 타임스탬프가 통과했습니다"

    print("OK — 서명 · 본문 · 조회 전부 통과")


if __name__ == "__main__":
    main()
