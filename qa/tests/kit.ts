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
  // 다른 단계 이름으로 찍으면(F1.4 안에서 도는 F1.9 두 번째 탭) 그 단계의 캡처로 셉니다.
  note("snap", { file, ...(id.includes(".") ? { step: id } : {}) });
}

// 대기값은 여기 한 곳. 줄마다 출처(원고 길이·실측 RUN)를 답니다. 다시 잴 때는 `./lab db show <단계>` 의 초 칸.
export const WAIT = {
  record: 150_000,        // 녹음: 원고 마지막 어절까지. 원고 111.6초, 실측 117–125초(115초 고정이던 131958Z 는 끝 두 줄 누락)
  recordFake: 120_000,    // 가짜 soniox 는 원고를 안 흘려 마지막 어절이 오지 않음 — 원고 111.6초 + 8초 고정(L-149)
  speakersSame: 90_000,   // F1.8 종료한 화면 화자: 실측 20–60초(가짜 38초)
  speakersNew: 60_000,    // F2.1 새로 연 화면 화자: 실측 4–6초
  speakersReload: 180_000,// F2.1 새로고침 뒤
  state: 30_000,          // 상태 전이(기록 중·중지됨·종료됨)
  analysis: 3 * 60_000,   // 분석 자동 요청 — 그대로(실측 3–21초)
  analysisDone: 10 * 60_000,
  chat: 3 * 60_000,       // 채팅 답 — 그대로
  lateLine: 30_000,       // F1.9 늦게 연 탭에 새 전사 줄: 가짜 soniox 는 몇 초마다 한 줄, 진짜는 원고 한 줄이 3–9초
  tabClosed: 5_000,       // F3.3 탭을 닫은 사이 ai 가 스트림에 계속 쓰게 두는 시간(답이 끝나기 전에 돌아와야 이어받기를 봄)
  mail: 30_000,           // I1.3 초대 → ministack 메일: 아웃박스 주기 PT10S + SQS. 실측 2.3초(09-25 API 로 한 통)
} as const;

/** 이름 있는 대기. 결과와 걸린 시간을 `wait` 줄로 남깁니다 — 대기값을 다시 잴 근거. 시간이 다 되면 false. */
export async function waited(id: keyof typeof WAIT, until: (ms: number) => Promise<unknown>, reason?: string) {
  const ms = WAIT[id], t = Date.now();
  const ok = await until(ms).then(() => true, () => false);
  note("wait", { id, ms, ok, took: Date.now() - t, ...(reason ? { reason } : {}) });
  return ok;
}

/** 가짜 업체(env 의 LAB_FAKE → QA_FAKE)면 그 업체 결과에 기댄 단언을 건너뜁니다. 건너뛴 사실은 annotation 으로 남습니다. */
export const FAKE = (process.env.QA_FAKE ?? "").split(",").filter(Boolean);
export function real(vendor: "soniox" | "pyannote" | "llm", why: string) {
  if (!FAKE.includes(vendor)) return true;
  base.info().annotations.push({ type: "가짜-제외", description: `${vendor} — ${why}` });
  note("fake-skip", { vendor, why });
  return false;
}

/** 도는 server 가 초대 메일을 보내는가(run.sh 가 컨테이너의 INVITATION_EMAIL_ENABLED 를 QA_MAIL 로). */
export const MAIL = process.env.QA_MAIL === "true";
type Mail = { MessageId: string; To?: string[]; Subject?: string; BodyText?: string; Timestamp: number };
/** ministack 이 받은 SES 메일 중 `to` 앞으로 `since`(ms) 뒤에 온 것. Playwright 컨테이너가 env 네트워크에 붙어야 닿습니다(run.sh --network).
 *  브라우저가 아니라 node 로 읽어서 본문의 토큰 링크가 trace 에 안 남습니다. */
export async function mail(to: string, since: number): Promise<Mail[]> {
  const r = await fetch("http://ministack:4566/_ministack/ses/messages");
  const all = Object.values(((await r.json()) as { messages?: Record<string, Mail[]> }).messages ?? {}).flat();
  return all.filter((m) => (m.To ?? []).includes(to) && m.Timestamp * 1000 >= since);
}

// 4xx·5xx·콘솔 오류·WS 수명을 events.jsonl 로. 로그 조합 때 시각으로 컨테이너 로그와 맞춥니다.
export function watch(page: Page, who: string, role?: string) {
  // 영상은 페이지를 만들 때 시작합니다. 둘째 탭도 제 파일 이름으로 남겨 관제가 탭마다 벽시계와 「어느 단계에서 연 탭」을 붙입니다.
  const at = new Date().toISOString();
  page.video()?.path().then((f) => note("video-start", { who, file: f.split("/").pop(), at, role }), () => {});
  // 소리와 합칠 화면: 브라우저가 프레임을 표시한 시각(ms)을 파일 이름으로 frames/<영상 이름>/ 에 둡니다. 끝나면 mux.mjs 가 서버 소리와 mp4 하나로.
  // Playwright 영상(webm)은 표시보다 0.1~0.9초 늦게 흔들리며 찍혀 소리와 못 맞춥니다(20260926T032839Z). 10fps 로 솎습니다.
  const dir = page.video()?.path().then((f) => { const d = `${RUN}/frames/${f.split("/").pop()!.replace(/\.webm$/, "")}`; mkdirSync(d, { recursive: true }); return d; });
  let last = 0;
  if (dir) page.screencast.start({ size: { width: 1440, height: 900 }, quality: 60, onFrame: async ({ data, timestamp }) => {
    if (timestamp - last < 90) return; last = timestamp;
    writeFileSync(`${await dir}/${timestamp.toFixed(1)}.jpg`, data);
  } }).catch(() => {});
  page.on("response", (r) => {
    if (r.status() >= 400 && /\/v1\/|\/ws\//.test(r.url())) note("http", { who, status: r.status(), method: r.request().method(), url: r.url() });
  });
  page.on("console", (m) => { if (m.type() === "error") note("console", { who, text: m.text().slice(0, 500) }); });
  page.on("pageerror", (e) => note("pageerror", { who, text: String(e).slice(0, 500) }));
  page.on("websocket", (ws) => {
    note("ws-open", { who, url: ws.url() });
    // 첫 오디오 프레임(이진) 시각 = 세션 wav 0초 + 배치 하나. 서버 startedAt 은 캡처 전에 찍혀 2~8초 앞섭니다 — 관제 소리 줄의 정답 자리.
    // 오디오 프레임(100ms 배치)마다 보낸 시각. 캡처가 실시간보다 느리면(20260926T013553Z S1 89%) 소리 n초 ≠ 벽시계 n초라,
    // 관제가 이 목록으로 소리 위치 ↔ 벽시계를 조각조각 잇습니다. 소켓이 닫힐 때 한 줄로(첫 시각 + ms 간격).
    const sentAt: number[] = [];
    ws.on("framesent", (f) => {
      if (typeof f.payload === "string") return;
      if (!sentAt.length) note("audio-first", { who, url: ws.url() });
      sentAt.push(Date.now());
    });
    ws.on("close", () => { if (sentAt.length) note("audio-frames", { who, first: new Date(sentAt[0]).toISOString(), gaps: sentAt.slice(1).map((t, i) => t - sentAt[i]) }); });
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
    // 녹음 막대(role=meter) 값이 DOM 에서 바뀐 벽시계 — 화면 프레임(표시 시각)과 대면 「막대가 얼마나 늦게 그려지나」가 나옵니다.
    await ctx.exposeFunction("__qaMeter", (b: [number, number][]) => note("meter", { who, b }));
    await ctx.addInitScript(() => {
      const buf: [number, number][] = [];
      const start = () => new MutationObserver((ms) => { const t = Date.now(); for (const m of ms) { const el = m.target as Element; if (el.getAttribute("role") === "meter") buf.push([t, Number(el.getAttribute("aria-valuenow"))]); } })
        .observe(document.body, { subtree: true, attributes: true, attributeFilter: ["aria-valuenow"] });
      if (document.body) start(); else addEventListener("DOMContentLoaded", start);
      setInterval(() => { const w = window as unknown as { __qaMeter?: (b: [number, number][]) => void }; if (buf.length && w.__qaMeter) w.__qaMeter(buf.splice(0)); }, 1000);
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
