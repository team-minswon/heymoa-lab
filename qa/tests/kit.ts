import { test as base, expect, type Page } from "@playwright/test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";

export const RUN = process.env.QA_RUN_DIR ?? "runs/local";
export const WS = "0QA000000W001";
mkdirSync(`${RUN}/steps`, { recursive: true });

let seq = 0;
// 단계마다 화면·접근성 트리를 남깁니다. 사람이 영상을 안 보고도 어디서 무엇이 보였는지 읽을 수 있게.
export async function snap(page: Page, name: string) {
  const n = String(++seq).padStart(2, "0");
  await page.screenshot({ path: `${RUN}/steps/${n}-${name}.png`, fullPage: false }).catch(() => {});
  writeFileSync(`${RUN}/steps/${n}-${name}.aria.yml`, `# ${page.url()}\n` + (await page.locator("body").ariaSnapshot().catch(() => "")));
}

export function note(kind: string, data: unknown) {
  appendFileSync(`${RUN}/events.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind, ...(data as object) }) + "\n");
}

// 4xx·5xx·콘솔 오류·WS 수명을 events.jsonl 로. 로그 조합 때 시각으로 컨테이너 로그와 맞춥니다.
export function watch(page: Page, who: string) {
  page.on("response", (r) => {
    if (r.status() >= 400 && /\/v1\/|\/ws\//.test(r.url())) note("http", { who, status: r.status(), method: r.request().method(), url: r.url() });
  });
  page.on("console", (m) => { if (m.type() === "error") note("console", { who, text: m.text().slice(0, 500) }); });
  page.on("pageerror", (e) => note("pageerror", { who, text: String(e).slice(0, 500) }));
  page.on("websocket", (ws) => {
    note("ws-open", { who, url: ws.url() });
    ws.on("close", () => note("ws-close", { who, url: ws.url() }));
  });
}

// trace 는 설정(use.trace)이 새 컨텍스트에도 걸어서 여기서 또 켜면 「이미 시작됨」으로 죽습니다.
// 영상은 반대로 기본 컨텍스트에만 걸립니다 — 여기서 명시하지 않으면 video.webm 이 안 남습니다(2026-09-23).
const member = (who: "A" | "B", state?: string) =>
  async ({ browser }: { browser: import("@playwright/test").Browser }, use: (p: Page) => Promise<void>, info: import("@playwright/test").TestInfo) => {
    const ctx = await browser.newContext({
      storageState: state,
      viewport: { width: 1440, height: 900 },
      locale: "ko-KR",
      timezoneId: "Asia/Seoul",
      recordVideo: { dir: `${info.outputDir}/video-${who}`, size: { width: 1440, height: 900 } },
    });
    const page = await ctx.newPage(); watch(page, who);
    await use(page);
    if (info.status !== info.expectedStatus) await snap(page, `실패지점-${who}`);
    await ctx.close();
  };

export const test = base.extend<{ a: Page; b: Page }>({
  a: member("A", process.env.QA_STATE_A),
  b: member("B", process.env.QA_STATE_B),
});
export { expect };
