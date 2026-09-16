"""화자 분리 업체(pyannote)의 최소 대역. `infra/fake-model` 과 같은 자리의 것입니다.

**값이 아니라 성질을 흉내 냅니다.** 202 를 돌려주고 끝나는 가짜는 서버의 webhook 경로를
한 줄도 안 지납니다. 여기가 답해야 하는 것은 셋입니다.

  ① 제출 본문의 `webhook` 필드로 **되돌아 친다** — 업체가 등록된 주소가 아니라 요청에
     실린 주소로 오기 때문입니다. 이 성질 덕분에 환경마다 주소가 달라도 안 부딪힙니다.
  ② 서명을 **업체가 실제로 내는 모양**으로 냅니다 — hex, 밀리초 타임스탬프.
     문서는 base64 와 초라고 적혀 있고 실물은 그게 아닙니다 (PyannoteWebhookVerifier).
  ③ **presigned URL 을 안 받습니다.** 문자열로 흘려보냅니다. 그래서 로컬에서 S3 가
     인터넷에 열려 있지 않아도 이 경로가 끝까지 돕니다.

새는 경로도 재현합니다. MODE·SKEW_SECONDS·WEBHOOK_DROP 을 보세요.
"""

import asyncio
import hashlib
import hmac
import json
import os
import time
import uuid

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

app = FastAPI()

SECRET = os.getenv("WEBHOOK_SECRET", "local-pyannote-webhook-secret")
DELAY = float(os.getenv("DELAY_SECONDS", "3"))
SPEAKERS = int(os.getenv("SPEAKERS", "2"))
DURATION = float(os.getenv("DURATION_SECONDS", "60"))
# succeeded | failed | status_only — status_only 는 jobId·status 만 보내고 본문을 비웁니다.
# 서버가 그때 GET /jobs/{id} 로 다시 가져가는지 보는 자리입니다.
MODE = os.getenv("MODE", "succeeded")
# 업체 시계가 우리보다 299초 앞선 것을 2026-08-19 에 실측했습니다. 그 창을 여기서 흔듭니다.
# signature-tolerance 15m 를 줄이면 여기 값으로 401 을 재현할 수 있습니다.
SKEW = int(os.getenv("SKEW_SECONDS", "0"))
# 1이면 webhook 을 아예 안 칩니다. 워치독이 poll-after(10m) 뒤에 조회로 줍는 경로를 봅니다.
DROP = os.getenv("WEBHOOK_DROP", "0") == "1"

jobs: dict[str, dict] = {}


def _result(job_id: str) -> dict:
    if MODE == "failed":
        return {"jobId": job_id, "status": "failed"}

    # 화자를 번갈아 가며 구간을 자릅니다. 겹치지 않고 빈틈도 없습니다 —
    # 매핑이 경계에서 무엇을 하는지는 서버 테스트가 볼 일이고, 여기는 모양만 맞춥니다.
    step = DURATION / max(SPEAKERS * 2, 1)
    turns = [
        {
            "speaker": f"SPEAKER_{i % SPEAKERS:02d}",
            "start": round(i * step, 3),
            "end": round((i + 1) * step, 3),
        }
        for i in range(SPEAKERS * 2)
    ]
    return {"jobId": job_id, "status": "succeeded", "output": {"diarization": turns}}


async def _fire(job_id: str, webhook: str) -> None:
    await asyncio.sleep(DELAY)

    full = _result(job_id)
    jobs[job_id] = full  # 조회는 언제나 전체를 돌려줍니다

    # status_only 는 **본문만** 줄입니다. 조회에는 결과가 그대로 남아 있어야
    # 서버가 다시 가져갈 수 있습니다.
    payload = {"jobId": job_id, "status": full["status"]} if MODE == "status_only" else full

    if DROP:
        print(f"[fake-pyannote] webhook 을 일부러 안 보냅니다: job={job_id}")
        return

    # **직렬화한 그 바이트에 서명합니다.** 객체를 두 번 직렬화하면 공백과 키 순서가
    # 달라져 서명이 절대 안 맞습니다 — 서버 쪽 주석이 경고하는 바로 그 함정입니다.
    raw = json.dumps(payload, separators=(",", ":"))
    ts = str(int((time.time() + SKEW) * 1000))  # 밀리초. 업체가 그렇게 보냅니다
    sig = hmac.new(SECRET.encode(), f"v0:{ts}:{raw}".encode(), hashlib.sha256).hexdigest()

    async with httpx.AsyncClient(timeout=10) as client:
        try:
            res = await client.post(
                webhook,
                content=raw.encode(),
                headers={
                    "Content-Type": "application/json",
                    "X-Signature": sig,
                    "X-Request-Timestamp": ts,
                },
            )
            print(f"[fake-pyannote] webhook -> {webhook} {res.status_code} job={job_id}")
        except Exception as exc:  # noqa: BLE001 — 가짜라 삼키고 로그만 남깁니다
            print(f"[fake-pyannote] webhook 실패: {exc}")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/diarize")
async def diarize(request: Request) -> JSONResponse:
    body = await request.json()
    job_id = str(uuid.uuid4())
    jobs[job_id] = {"jobId": job_id, "status": "running"}

    print(f"[fake-pyannote] 제출 받음 job={job_id} url={str(body.get('url'))[:80]}... webhook={body.get('webhook')}")

    # 제출 본문에 실려 온 주소로 되돌아 칩니다. 우리가 등록해 둔 주소가 아닙니다.
    asyncio.create_task(_fire(job_id, body["webhook"]))

    return JSONResponse({"jobId": job_id, "status": "created"})


@app.get("/v1/jobs/{job_id}")
async def job(job_id: str) -> JSONResponse:
    return JSONResponse(jobs.get(job_id, {"jobId": job_id, "status": "running"}))
