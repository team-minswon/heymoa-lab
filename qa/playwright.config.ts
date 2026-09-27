import { defineConfig } from "@playwright/test";

// 브라우저는 박스 안 컨테이너에서 돌고, 사람처럼 공개 주소로 들어갑니다 — 같은 출처라 쿠키·WS 가 그대로입니다.
// 브라우저 마이크(Chromium 의 파일 재생 장치)가 QA_AUDIO 를 반복 재생합니다. 권한 창은 뜨지 않습니다.
const RUN = process.env.QA_RUN_DIR ?? "runs/local";
export default defineConfig({
  testDir: "./tests",
  outputDir: `${RUN}/pw`,
  timeout: 20 * 60_000,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: `${RUN}/result.json` }], ["html", { outputFolder: `${RUN}/html`, open: "never" }]],
  use: {
    baseURL: process.env.QA_BASE_URL,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    video: "on",
    trace: "on",
    screenshot: "on",
    permissions: ["microphone"],
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        `--use-file-for-fake-audio-capture=${process.env.QA_AUDIO ?? "/qa/audio/meeting-3p-v1.wav"}`,
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
  },
});
