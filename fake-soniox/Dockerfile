# 로컬 확인 전용. 배포에 안 씁니다.
# `websockets` 를 더 넣습니다 -- uvicorn 은 기본으로 WebSocket 을 못 씁니다.
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
WORKDIR /app
RUN uv pip install --system fastapi uvicorn websockets
COPY app.py .
EXPOSE 8300
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8300"]
