# QA 화면 프레임 + 서버 소리 → mp4. Playwright 이미지(node)에 우분투 ffmpeg 만 더합니다.
FROM mcr.microsoft.com/playwright:v1.61.1-noble
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
