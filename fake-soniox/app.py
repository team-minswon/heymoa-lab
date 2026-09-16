"""실시간 전사 업체(Soniox)의 최소 대역. `fake-pyannote` 와 같은 자리의 것입니다.

**왜 만들었나.** 이것이 없으면 실시간 전사 경로를 **랩에서 한 번도 못 돌립니다.**
`SONIOX_API_KEY` 가 비면 전사가 통째로 꺼져서, 회의는 끝까지 돌지만 그 길은 안 지납니다.
그래서 이 경로의 실패는 **전부 운영에서 처음 만납니다** — 재시도 가능한 오류 셋,
유휴 타임아웃, 재연결, 발화 경계.

**값이 아니라 성질을 흉내 냅니다.** 서버가 실제로 분기하는 자리만 답합니다.

  ① 설정은 **URL 쿼리가 아니라 연결 직후 JSON 한 통**입니다 (SonioxRealtimeMessageCodec).
  ② `is_final` 과 `<end>` 는 **다른 질문**입니다 — 확정 여부와 발화 경계.
     둘을 같이 내야 서버의 묶는 로직이 돕니다.
  ③ `{"type":"finalize"}` 는 끝이 아니라 「여기까지 확정하라」입니다. `<fin>` 만 주고
     **연결은 열어 둡니다.** 끝내는 것은 **빈 text frame** 입니다 — 서버가 그걸 헷갈려
     중지할 때마다 10초를 기다렸다 실패한 사고가 실제로 있었습니다. 가짜가 이 성질을
     지켜야 같은 사고가 랩에서 다시 잡힙니다.
  ④ 오류는 `error_type` 으로 갈립니다 — 서버가 재시도할지를 그 값으로 정합니다.
     `request_timeout` · `max_duration_reached` · `service_unavailable` 이 재시도 대상.

MODE 로 실패를 부릅니다. 기본은 정상입니다.
"""

import asyncio
import json
import os

from fastapi import FastAPI, WebSocket, WebSocketDisconnect

app = FastAPI()

# ok | error | close | silent | slow
#   error   지정한 error_type 으로 끊습니다 (재시도 여부를 서버가 정하는지 보는 자리)
#   close   인사 없이 소켓을 닫습니다 (transport 죽음)
#   silent  받기만 하고 아무것도 안 보냅니다 (유휴 타임아웃을 부릅니다)
#   slow    첫 토큰까지 오래 끕니다
MODE = os.getenv("MODE", "ok")
ERROR_TYPE = os.getenv("ERROR_TYPE", "service_unavailable")
FIRST_TOKEN_DELAY = float(os.getenv("FIRST_TOKEN_DELAY_SECONDS", "0"))
# 오디오 몇 덩이마다 토큰 한 개를 낼지. 실제 업체는 소리를 보고 정하지만
# 우리는 세는 것으로 갈음합니다 — 서버가 보는 것은 「토큰이 온다」뿐입니다.
CHUNKS_PER_TOKEN = int(os.getenv("CHUNKS_PER_TOKEN", "5"))
# 몇 토큰마다 발화가 끝나는지
TOKENS_PER_UTTERANCE = int(os.getenv("TOKENS_PER_UTTERANCE", "4"))

WORDS = ["오늘", "회의는", "배포", "순서를", "먼저", "정하고", "나머지는", "다음에", "봅니다"]


@app.get("/healthz")
async def healthz() -> dict:
    return {"ok": True, "mode": MODE}


@app.websocket("/transcribe-websocket")
async def transcribe(ws: WebSocket) -> None:
    await ws.accept()

    # ① 첫 통은 반드시 설정 JSON 입니다. 없으면 업체가 거절합니다.
    try:
        config = json.loads(await ws.receive_text())
    except (WebSocketDisconnect, ValueError):
        return
    # **v5 전용 필드를 안 보내면 실물은 세션을 거절합니다.** 그 성질을 지킵니다 —
    # 옛 모델로 내렸을 때 랩에서도 같은 실패가 나야 합니다.
    if "endpoint_sensitivity" not in config:
        await _fail(ws, "invalid_request", "endpoint_sensitivity 가 없습니다", "invalid_request")
        return

    if MODE == "close":
        await ws.close(code=1011)
        return
    if MODE == "error":
        await _fail(ws, ERROR_TYPE, f"가짜가 부른 실패입니다: {ERROR_TYPE}", ERROR_TYPE)
        return

    state = {"chunks": 0, "tokens": 0, "ms": 0}
    if FIRST_TOKEN_DELAY:
        await asyncio.sleep(FIRST_TOKEN_DELAY)

    while True:
        try:
            message = await ws.receive()
        except (WebSocketDisconnect, RuntimeError):
            return
        if message.get("type") == "websocket.disconnect":
            return

        if (text := message.get("text")) is not None:
            # 🔴 **빈 text frame 이 스트림 종료 신호입니다.** JSON 이 아닙니다.
            #    남은 응답과 `finished` 를 보내고 소켓을 닫습니다 — 이걸 안 하면 서버가
            #    final-drain-timeout(10초)까지 기다렸다 STT_TRANSCRIPTION_FAILED 로 끝납니다.
            #    **서버 쪽 주석에 그게 예전에 실제로 났던 사고로 적혀 있습니다**
            #    (SonioxRealtimeTranscriptionConnection.finish).
            if text == "":
                await _send(ws, [_token("<fin>", state, final=True)], finished=True)
                await ws.close(code=1000)
                return
            try:
                kind = json.loads(text).get("type")
            except ValueError:
                # 모르는 것이 와도 안 죽습니다. 죽으면 서버에는 「업체가 끊었다」로만 보입니다.
                continue
            # keepalive 에는 아무것도 안 돌려줍니다. 실물도 그렇습니다 —
            # 연결을 살려 두는 것이 전부입니다.
            if kind == "keepalive":
                continue
            # ③ finalize 는 **끝이 아닙니다.** `<fin>` 만 주고 열어 둡니다.
            #    서버가 이걸로 끝내려 하면 영영 안 끝나야 맞습니다 — 그 실패를 재현합니다.
            if kind == "finalize":
                await _send(ws, [_token("<fin>", state, final=True)])
                continue
            continue

        if message.get("bytes") is None or MODE == "silent":
            continue

        state["chunks"] += 1
        if state["chunks"] % CHUNKS_PER_TOKEN:
            continue

        word = WORDS[state["tokens"] % len(WORDS)]
        state["tokens"] += 1
        # ② 확정 토큰 다음에, 발화가 끝났으면 `<end>` 를 **같은 통에** 실어 보냅니다.
        tokens = [_token(word, state, final=True)]
        if state["tokens"] % TOKENS_PER_UTTERANCE == 0:
            tokens.append(_token("<end>", state, final=True, width=0))
        await _send(ws, tokens)


def _token(text: str, state: dict, *, final: bool, width: int = 400) -> dict:
    start = state["ms"]
    state["ms"] += width
    return {
        "text": text,
        "start_ms": start,
        "end_ms": start + width,
        "is_final": final,
        "confidence": 0.95,
        "language": "ko",
    }


async def _send(ws: WebSocket, tokens: list, *, finished: bool = False) -> None:
    # 빈 배열도 그대로 보냅니다 — 서버가 빈 것을 안 싣는지 보는 자리입니다.
    await ws.send_text(json.dumps({"tokens": tokens, "finished": finished}))


async def _fail(ws: WebSocket, code: str, message: str, error_type: str) -> None:
    # ④ 서버는 `error_type` 으로 재시도를 정합니다. `error_code` 가 아닙니다.
    await ws.send_text(
        json.dumps({"error_code": code, "error_message": message, "error_type": error_type})
    )
    await ws.close(code=1011)
