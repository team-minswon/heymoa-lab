import { test, expect, snap, note, step, WAIT, RUN } from "./kit";
import { existsSync, writeFileSync } from "node:fs";
import type { Page, WebSocketRoute } from "@playwright/test";
import { dock, endMeeting, newMeeting, status } from "./meeting";

// PRO-51 끊김 복구 (docs qa.md Q8·Q10). 전사 소켓을 Playwright 가 가운데서 이어 주고, 끊을 때는 양쪽 프레임을 버립니다.
// 브라우저 offline 만으로는 이미 열린 WebSocket 이 계속 흘러 리스가 식지 않습니다 — 그래서 소켓을 직접 막습니다.
const panel = (p: Page) => p.getByRole("tabpanel", { name: "스크립트" });

function wire(page: Page, who: string) {
  const s = { cut: false, opened: [] as number[], live: [] as { ws: WebSocketRoute; server: WebSocketRoute }[] };
  page.routeWebSocket(/\/ws\/transcriptions/, (ws) => {
    s.opened.push(Date.now());
    note("wire-open", { who, cut: s.cut });
    if (s.cut) return ws.close({ code: 1011, reason: "qa cut" });
    const server = ws.connectToServer();
    ws.onMessage((m) => { if (!s.cut) server.send(m); });
    server.onMessage((m) => { if (!s.cut) ws.send(m); });
    s.live.push({ ws, server });
  });
  return {
    s,
    /** 양쪽 프레임을 버립니다. 소켓은 열린 채 — 와이파이 먹통. */
    cut() { s.cut = true; note("wire-cut", { who }); },
    /** 열린 소켓을 양쪽에서 닫고 막아 둡니다 — 망 전환(RST). server 쪽만 닫으면 server 가 42초 하트비트로야 알았습니다(20260926T095705Z). */
    rst() { s.cut = true; for (const { ws, server } of s.live.splice(0)) { server.close().catch(() => {}); ws.close({ code: 1001, reason: "qa rst" }).catch(() => {}); } note("wire-rst", { who }); },
    /** 열린 소켓을 양쪽에서 닫고 다시 이어 줍니다 — 망 전환(RST). */
    heal() {
      s.cut = false;
      for (const { ws, server } of s.live.splice(0)) { server.close().catch(() => {}); ws.close({ code: 1001, reason: "qa heal" }).catch(() => {}); }
      note("wire-heal", { who });
    },
  };
}

/** 스크립트 글자 수가 처음 바뀐 시각까지 걸린 ms. 안 바뀌면 null. */
async function firstChange(p: Page, since: number, ms: number) {
  const len = () => panel(p).innerText().then((t) => t.length, () => -1);
  const base = await len();
  for (let t = Date.now(); Date.now() - t < ms; await p.waitForTimeout(250)) if ((await len()) !== base) return Date.now() - since;
  return null;
}

async function transcript(p: Page, id: string, file: string) {
  const r = await p.request.get(`/v1/notes/${id}/transcript`);
  const body = await r.json().catch(() => null);
  writeFileSync(`${RUN}/${file}`, JSON.stringify({ status: r.status(), body }, null, 2));
  return body?.data;
}

// 와이파이 먹통: server 는 STOMP 하트비트가 끊긴 뒤에야 떼어 냅니다(20260926T094944Z 에서 끊긴 지 42초) → 리스 15초 → 종료 가능.
// 그 사이 브라우저의 재개 창(30초)이 먼저 닫힙니다.
test("S5 녹음자 A 가 끊긴 채 B 가 회의를 끝낸다 — 리스 전 409, 식은 뒤 종료, A 에 못 올린 소리", async ({ a, b }) => {
  const w = wire(a, "A");
  const path = await step("S5.1 A 가 새 회의를 만들고 B 가 같은 회의를 연다 — 「시작 전」", async () => {
    const path = await newMeeting(a, "끊긴 녹음자");
    await b.goto(`${path}?view=full&tab=transcript`);
    await status(b, "시작 전");
    return path;
  });
  const id = path.split("/").pop()!;
  const end = async (tag: string) => {
    const r = await b.request.post(`/v1/notes/${id}/meeting-end`);
    const body = await r.json().catch(() => null);
    note("s5-end", { tag, status: r.status(), code: body?.error?.code ?? null });
    return { status: r.status(), code: body?.error?.code ?? null, body };
  };

  await step("S5.2 A 녹음 시작", async () => {
    await dock(a).getByRole("button", { name: "회의 시작" }).click();
    await status(a, "기록 중");
    await status(b, "기록 중");
    await expect(panel(b).getByRole("article").first(), "B 스크립트에 전사 줄").toBeVisible({ timeout: WAIT.lateLine });
    await a.waitForTimeout(20_000);
  });

  let cutAt = 0;
  await step("S5.3 A 끊김 — 소켓 먹통 + offline", async () => {
    w.cut();
    await a.context().setOffline(true);
    cutAt = Date.now();
    await a.waitForTimeout(3_000);
    await snap(a, "A-끊김");
  });

  await step("S5.4 A 연결을 아직 살아 있다고 보는 동안(리스) B 가 종료하면 409", async () => {
    const r = await end("lease-held");
    writeFileSync(`${RUN}/S5-end-409.json`, JSON.stringify({ afterCutMs: Date.now() - cutAt, ...r }, null, 2));
    expect(r.status, "끊긴 지 3초, B 의 종료").toBe(409);
    expect(r.code, "거절 코드").toBe("MEETING_RECORDING");
  });

  await step("S5.5 리스가 만료된 뒤 B 가 종료하면 성공", async () => {
    let r = await end("poll");
    while (r.status === 409 && Date.now() - cutAt < 90_000) { await b.waitForTimeout(1_000); r = await end("poll"); }
    const took = Date.now() - cutAt;
    writeFileSync(`${RUN}/S5-end-ok.json`, JSON.stringify({ afterCutMs: took, ...r }, null, 2));
    note("s5-end-ok", { afterCutMs: took, status: r.status });
    expect(r.status, `끊긴 뒤 ${took}ms, B 의 종료`).toBe(200);
    expect.soft(took, "리스 15초보다 일찍 풀렸습니다").toBeGreaterThanOrEqual(10_000);
    await status(b, "종료됨");
  });

  await step("S5.6 A 가 다시 연결되면 「못 올린 소리 N초」 안내가 뜬다", async () => {
    await a.context().setOffline(false);
    w.heal();
    const msg = a.getByText(/회의가 끝나 이 기기에 남은 소리 \d+초를 올리지 못했어요/).first();
    const shown = await msg.waitFor({ timeout: 60_000 }).then(() => true, () => false);
    note("s5-lost", { shown, text: shown ? await msg.innerText() : null });
    await snap(a, "A-돌아옴");
    await snap(b, "B-종료후");
    expect(shown, "A 화면에 「못 올린 N초」").toBe(true);
    await status(a, "종료됨");
  });
});

// RST: server 가 곧바로 떼어 내 리스가 15초 안에 식습니다 → 브라우저 재개 창(30초) 안에 회의가 끝납니다.
test("S6 녹음자 A 의 소켓이 server 쪽에서 끊긴 채(RST) B 가 회의를 끝낸다 — 재개 창 안에서 종료, A 에 못 올린 소리", async ({ a, b }) => {
  const w = wire(a, "A");
  const path = await step("S6.1 A 가 새 회의를 만들고 B 가 같은 회의를 연다 — 「시작 전」", async () => {
    const path = await newMeeting(a, "끊긴 녹음자");
    await b.goto(`${path}?view=full&tab=transcript`);
    await status(b, "시작 전");
    return path;
  });
  const id = path.split("/").pop()!;
  const end = async (tag: string) => {
    const r = await b.request.post(`/v1/notes/${id}/meeting-end`);
    const body = await r.json().catch(() => null);
    note("s6-end", { tag, status: r.status(), code: body?.error?.code ?? null });
    return { status: r.status(), code: body?.error?.code ?? null, body };
  };

  await step("S6.2 A 녹음 시작", async () => {
    await dock(a).getByRole("button", { name: "회의 시작" }).click();
    await status(a, "기록 중");
    await status(b, "기록 중");
    await expect(panel(b).getByRole("article").first(), "B 스크립트에 전사 줄").toBeVisible({ timeout: WAIT.lateLine });
    await a.waitForTimeout(20_000);
  });

  let cutAt = 0;
  await step("S6.3 A 끊김 — server 쪽 소켓 닫힘 + offline", async () => {
    w.rst();
    await a.context().setOffline(true);
    cutAt = Date.now();
    await a.waitForTimeout(3_000);
    await snap(a, "A-끊김");
  });

  await step("S6.4 A 연결을 아직 살아 있다고 보는 동안(리스) B 가 종료하면 409", async () => {
    const r = await end("lease-held");
    writeFileSync(`${RUN}/S6-end-409.json`, JSON.stringify({ afterCutMs: Date.now() - cutAt, ...r }, null, 2));
    expect(r.status, "끊긴 지 3초, B 의 종료").toBe(409);
    expect(r.code, "거절 코드").toBe("MEETING_RECORDING");
  });

  await step("S6.5 리스가 만료된 뒤 B 가 종료하면 성공", async () => {
    let r = await end("poll");
    while (r.status === 409 && Date.now() - cutAt < 90_000) { await b.waitForTimeout(1_000); r = await end("poll"); }
    const took = Date.now() - cutAt;
    writeFileSync(`${RUN}/S6-end-ok.json`, JSON.stringify({ afterCutMs: took, ...r }, null, 2));
    note("s6-end-ok", { afterCutMs: took, status: r.status });
    expect(r.status, `끊긴 뒤 ${took}ms, B 의 종료`).toBe(200);
    expect.soft(took, "리스 15초보다 일찍 풀렸습니다").toBeGreaterThanOrEqual(10_000);
    await status(b, "종료됨");
  });

  await step("S6.6 A 가 다시 연결되면 「못 올린 소리 N초」 안내가 뜬다", async () => {
    await a.context().setOffline(false);
    w.heal();
    const msg = a.getByText(/회의가 끝나 이 기기에 남은 소리 \d+초를 올리지 못했어요/).first();
    const shown = await msg.waitFor({ timeout: 60_000 }).then(() => true, () => false);
    note("s6-lost", { shown, text: shown ? await msg.innerText() : null });
    await snap(a, "A-돌아옴");
    await snap(b, "B-종료후");
    expect(shown, "A 화면에 「못 올린 N초」").toBe(true);
    await status(a, "종료됨");
  });
});

// Q10: 진짜 Soniox 위에서 망 전환 한 번과 server kill 한 번. 판정보다 기록 — 걸친 문장·이음매·재부착 뒤 지연은 사람이 읽습니다.
// server kill 은 브라우저가 못 하므로 runs/<ID>/kill-server.req 를 쓰면 박스 쪽 감시가 죽이고 다시 띄운 뒤 .done 을 씁니다(감시가 없으면 건너뜀).
test("R1 진짜 전사 위 망 전환과 server kill", async ({ a }) => {
  const w = wire(a, "A");
  const path = await step("R1.1 A 가 새 회의를 만든다", async () => newMeeting(a, "끊김 복구"));
  const id = path.split("/").pop()!;
  await a.goto(`${path}?view=full&tab=transcript`);

  await step("R1.2 녹음을 시작해 첫 전사 줄이 뜬 뒤 25초 더 녹음한다", async () => {
    await dock(a).getByRole("button", { name: "회의 시작" }).click();
    await status(a, "기록 중");
    await expect(panel(a).getByRole("article").first()).toBeVisible({ timeout: WAIT.lateLine });
    await a.waitForTimeout(25_000);
  });

  await step("R1.3 망 전환 — 4초 먹통 뒤 소켓을 끊고 다시", async () => {
    w.cut();
    await a.waitForTimeout(4_000);
    await snap(a, "먹통");
    const n = w.s.opened.length;
    w.heal();
    const healAt = Date.now();
    await expect.poll(() => w.s.opened.length, { timeout: 30_000 }).toBeGreaterThan(n);
    const reopenMs = w.s.opened.at(-1)! - healAt;
    const textMs = await firstChange(a, healAt, 30_000);
    note("r1-switch", { reopenMs, textMs });
    await a.waitForTimeout(30_000);
    await snap(a, "전환-뒤");
  });

  await step("R1.4 녹음 중 server 를 죽였다 살리고 소켓이 다시 붙는지 본다", async () => {
    const req = `${RUN}/kill-server.req`, done = `${RUN}/kill-server.done`;
    writeFileSync(req, new Date().toISOString());
    const n = w.s.opened.length, t = Date.now();
    const ok = await expect.poll(() => existsSync(done), { timeout: 20_000 }).toBe(true).then(() => true, () => false);
    if (!ok) { note("r1-kill", { skipped: "감시 없음" }); test.info().annotations.push({ type: "건너뜀", description: "kill 감시 없음" }); return; }
    // server 가 다시 뜨고 브라우저가 다시 붙을 때까지(JVM 기동 포함)
    await expect.poll(() => w.s.opened.length, { timeout: 5 * 60_000, intervals: [1_000] }).toBeGreaterThan(n);
    await status(a, "기록 중");
    const back = Date.now();
    const textMs = await firstChange(a, back, 60_000);
    note("r1-kill", { reattachAfterKillMs: back - t, textMs });
    await a.waitForTimeout(30_000);
    await snap(a, "kill-뒤");
  });

  await step("R1.5 중지·종료하고 전사 결과의 빈 구간을 남긴다", async () => {
    await dock(a).getByRole("button", { name: "중지" }).click();
    await endMeeting(a, "R1-end");
    await status(a, "종료됨");
    const d = await transcript(a, id, "R1-transcript.json");
    note("r1-gaps", { gaps: d?.transcriptGaps ?? null, lost: d?.gaps ?? null });
  });
});
