# 로컬 확인 전용. 배포에 안 씁니다.
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
WORKDIR /app
RUN uv pip install --system fastapi uvicorn httpx
COPY app.py .
EXPOSE 8200
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8200"]
