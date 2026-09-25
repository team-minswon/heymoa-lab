import { test as base, expect, type Page } from "@playwright/test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { relative } from "node:path";

export const RUN = process.env.QA_RUN_DIR ?? "runs/local";
export const WS = "0QA000000W001";
mkdirSync(`${RUN}/steps`, { recursive: true });

// 제목 머리의 id(`F1 `·`F1.8 `). platform/labdb.mjs 의 ID_RE 와 같은 모양 — 관제가 스펙을 읽을 때 이 모양이 없으면 던집니다.
export const ID_RE = /^([A-Z]\d+(?:\.\d+)?) /;
const testId = () => { try { return ID_RE.exec(base.info().title)?.[1] ?? null; } catch { return null; } };
// 지금 도는 단계 id. worker 가 다시 뜨면 비지만 한 단계 안에서만 쓰므로 괜찮습니다.
let current: string | null = null;

export function note(kind: string, data: unknown) {
  appendFileSync(`${RUN}/events.jsonl`, JSON.stringify({ at: new Date().toISOString(), test: testId(), step: current, kind, ...(data as object) }) + "\n");
}

/** 부른 자리(스펙 파일:줄). test.step 에 넘기지 않으면 HTML report·trace 의 단계 위치가 이 파일이 됩니다. */
function caller() {
  for (const l of (new Error().stack ?? "").split("\n").slice(2)) {
    const m = /\(?([^\s()]+\.ts):(\d+):(\d+)\)?\s*$/.exec(l);
    if (m && !m[1].endsWith("/kit.ts")) return { file: m[1], line: Number(m[2]), column: Number(m[3]) };
  }
  return undefined;
}

/** test.step 에 id 를 붙입니다. 단계 시각 창은 여기 note 로 남깁니다 — JSON reporter 의 step 에는 시작 시각이 없습니다. */
export async function step<T>(title: string, fn: () => Promise<T>): Promise<T> {
  const id = ID_RE.exec(title)?.[1];
  if (!id) throw new Error(`단계 제목에 id 가 없습니다: ${title}`);
  const location = caller();
  const prev = current;
  current = id;
  note("step", { phase: "start", loc: location ? `${relative(process.cwd(), location.file)}:${location.line}` : null });
  try {
    const r = await base.step(title, fn, { location });
    note("step", { phase: "end" });
    return r;
  } catch (e) {
    note("step", { phase: "fail" });
    throw e;
  } finally { current = prev; }
}

// 단계마다 화면·접근성 트리를 남깁니다. 이름은 단계 id 로 — 번호를 세면 worker 가 다시 뜰 때 앞 캡처를 덮습니다.
export async function snap(page: Page, name: string, id = current ?? testId() ?? "X") {
  if (page.url() === "about:blank") return;
  const file = `steps/${id}-${name}.png`;
  const ok = await page.screenshot({ path: `${RUN}/${file}`, fullPage: false }).then(() => true, () => false);
  if (!ok) return note("snap-miss", { file });
  writeFileSync(`${RUN}/${file.replace(/\.png$/, ".aria.yml")}`, `# ${page.url()}\n` + (await page.locator("body").ariaSnapshot().catch(() => "")));
  note("snap", { file });
}

/** 가짜 업체(env 의 LAB_FAKE → QA_FAKE)면 그 업체 결과에 기댄 단언을 건너뜁니다. 건너뛴 사실은 annotation 으로 남습니다. */
const FAKE = (process.env.QA_FAKE ?? "").split(",").filter(Boolean);
export function real(vendor: "soniox" | "pyannote" | "llm", why: string) {
  if (!FAKE.includes(vendor)) return true;
  base.info().annotations.push({ type: "가짜-제외", description: `${vendor} — ${why}` });
  note("fake-skip", { vendor, why });
  return false;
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
    if (info.status !== info.expectedStatus) await snap(page, `실패-${who}`, ID_RE.exec(info.title)?.[1] ?? "X");
    await ctx.close();
  };

export const test = base.extend<{ a: Page; b: Page }>({
  a: member("A", process.env.QA_STATE_A),
  b: member("B", process.env.QA_STATE_B),
});
export { expect };
