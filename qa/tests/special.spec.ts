import { test, expect, snap, note, step, WAIT, RUN, WS } from "./kit";
import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";

// 특수 시나리오 — 두 계정(A=ADMIN, B=MEMBER)이 같은 회의를 만집니다. 각 테스트가 자기 노트를 만듭니다.
// 판정의 본체는 DB(qa/check.sh)이고, 화면에서는 「상대의 동작이 새로고침 없이 보이는가」를 봅니다.
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(5, 19);
const topBar = (p: Page) => p.locator('[data-slot="note-top-bar"]').first();
const dock = (p: Page) => p.getByLabel("녹음 제어");
const status = (p: Page, s: string) => expect(topBar(p).getByText(s, { exact: true })).toBeVisible({ timeout: WAIT.state });

async function newMeeting(a: Page, title: string) {
  await a.goto(`/w/${WS}`);
  await a.getByRole("button", { name: /^(첫 프로젝트 만들기|새 프로젝트)$/ }).first().click();
  const project = `QA ${title} ${stamp()}`;
  await a.getByLabel("프로젝트 이름").fill(project);
  await a.getByRole("dialog").getByRole("button", { name: /만들기/ }).click();
  await expect(a.getByLabel("프로젝트 이름")).toBeHidden();
  await a.getByRole("navigation", { name: "워크스페이스" }).getByRole("button", { name: project, exact: true }).click();
  await a.getByRole("button", { name: /^(새 노트|새 회의 만들기)$/ }).first().click();
  await a.getByLabel("회의 이름").fill(`${title} ${stamp()}`);
  await a.getByRole("dialog").getByRole("button", { name: /만들기/ }).click();
  await status(a, "시작 전");
  await a.getByRole("combobox", { name: "참여자 선택" }).click();
  await a.getByLabel("이름이나 이메일로 참여자 검색").fill("이서연");
  await a.getByRole("option", { name: /이서연/ }).click();
  await a.keyboard.press("Escape");
  await a.getByRole("button", { name: "변경 저장" }).click();
  await expect(a.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
  const path = new URL(a.url()).pathname;
  note("note", { title, url: a.url() });
  return path;
}

// APP-694: 기록 중엔 누구도 못 끝냅니다. 부르는 쪽이 먼저 중지해 두어야 합니다.
async function endMeeting(p: Page, file: string) {
  await status(p, "중지됨");
  const resp = p.waitForResponse((r) => r.request().method() === "POST" && /\/meeting-end$/.test(r.url()), { timeout: WAIT.state });
  await p.getByRole("group", { name: "회의 상태 및 제어" }).getByRole("button", { name: "회의 종료" }).click();
  await p.getByRole("alertdialog").getByRole("button", { name: "회의 종료" }).click();
  const r = await resp;
  writeFileSync(`${RUN}/${file}-post.json`, JSON.stringify({ url: r.url(), status: r.status(), body: await r.json().catch(() => null) }, null, 2));
  const id = new URL(p.url()).pathname.split("/").pop();
  const g = await p.request.get(`/v1/notes/${id}`);
  writeFileSync(`${RUN}/${file}-get.json`, JSON.stringify({ status: g.status(), body: await g.json().catch(() => null) }, null, 2));
}

// S1.3(녹음 중 B 종료 → A 세션이 끊김)은 APP-694 로 없어진 흐름이라 번호를 비워 둡니다.
test("S1 A 가 녹음하는 중엔 아무도 못 끝내고, A 가 중지한 뒤 B 가 끝낸다", async ({ a, b }) => {
  // A 가 보내는 오디오(이진 프레임) 시각. 종료 뒤에도 이어지면 마이크가 켜진 채입니다.
  const audioAt: number[] = [];
  a.on("websocket", (ws) => ws.on("framesent", (f) => { if (typeof f.payload !== "string") audioAt.push(Date.now()); }));
  const path = await step("S1.1 회의 준비", async () => {
    const path = await newMeeting(a, "상대 종료");
    await b.goto(`${path}?view=full&tab=transcript`);
    await status(b, "시작 전");
    return path;
  });

  await step("S1.2 A 녹음 시작 → B 화면이 따라온다", async () => {
    await dock(a).getByRole("button", { name: "회의 시작" }).click();
    await status(a, "기록 중");
    await status(b, "기록 중");
    // B 는 보는 사람입니다 — 스크립트에 A 의 전사가 실시간으로 들어와야 합니다.
    await expect(b.getByRole("tabpanel", { name: "스크립트" }).getByRole("article").first(), "B 가 보는 스크립트에 전사 줄이 오지 않습니다").toBeVisible({ timeout: WAIT.lateLine });
    await a.waitForTimeout(30_000);
    await snap(a, "상대종료-A-녹음중");
    await snap(b, "상대종료-B-보는중");
  });

  await step("S1.4 A 녹음 중엔 B 가 끝낼 수 없다 — 버튼은 잠기고 API 는 409", async () => {
    const bEnd = b.getByRole("group", { name: "회의 상태 및 제어" }).getByRole("button", { name: "회의 종료" });
    await expect(bEnd, "A 녹음 중 B 의 회의 종료 버튼").toBeDisabled({ timeout: WAIT.state });
    await expect.soft(bEnd, "잠긴 회의 종료의 툴팁(설명)").toHaveAccessibleDescription(/중지한 뒤 종료할 수 있습니다/);
    const r = await b.request.post(`/v1/notes/${path.split("/").pop()}/meeting-end`);
    const body = await r.json().catch(() => null);
    writeFileSync(`${RUN}/상대종료-end-409.json`, JSON.stringify({ via: "api", status: r.status(), body }, null, 2));
    note("s1-b-end-while-recording", { status: r.status(), code: body?.error?.code ?? null });
    expect(r.status(), "A 녹음 중 B 의 종료 API").toBe(409);
    expect(body?.error?.code, "거절 코드").toBe("MEETING_RECORDING");
    await b.waitForTimeout(3_000);
    await status(a, "기록 중");
    await status(b, "기록 중");
    await snap(b, "상대종료-B-잠김");
  });

  await step("S1.5 A 중지 → 두 화면 중지됨", async () => {
    await dock(a).getByRole("button", { name: "중지" }).click();
    await status(a, "중지됨");
    await status(b, "중지됨");
    await snap(b, "상대종료-B-중지됨");
  });

  await step("S1.6 B 종료 → 두 화면 종료됨, 잘림 안내 없음", async () => {
    await endMeeting(b, "상대종료-end");
    await status(b, "종료됨");
    await status(a, "종료됨");
    await expect(dock(a).getByRole("button", { name: "중지" })).toBeHidden({ timeout: WAIT.state });
    const endedAt = Date.now();
    // 뒤늦은 오디오 정산을 기다립니다(DB 판정은 check.sh). 그 20초 안에 A 에 「네트워크가 불안정」 토스트가 뜨면 안 됩니다 —
    // web 이 completed 에서 녹음 세션을 닫지 않아 마이크가 켜진 채 정체 감시가 터지던 자리(053644Z, web d313497 이 고침).
    const unstable = await a.getByText(/네트워크가 불안정/).first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
    const late = audioAt.filter((t) => t > endedAt + 3_000).length;
    // 중지로 끝까지 받았으니 봉인은 COMPLETE — 잘림 안내가 어느 화면에도 없어야 합니다(B 는 안내가 그려지는 스크립트 탭).
    const truncated = { a: await a.getByTestId("recording-truncated").count(), b: await b.getByTestId("recording-truncated").count() };
    note("s1-a-after-end", { unstable, audioFramesAfterEnd: late, truncated });
    await snap(a, "상대종료-A-종료후");
    await snap(b, "상대종료-B-종료후");
    expect(unstable, "끝난 뒤 A 에 「네트워크가 불안정」 알림이 떴습니다").toBe(false);
    expect(late, "끝난 뒤에도 A 가 오디오 프레임을 보냈습니다").toBe(0);
    expect(truncated, "「기록이 끝까지 저장되지 못했습니다」 안내").toEqual({ a: 0, b: 0 });
  });
});

test("S4 A·B 교대: 거부 → A 중지 → B 재개 → B 중지 → A 종료", async ({ a, b }) => {
  await step("S4.1 준비", async () => {
    const path = await newMeeting(a, "교대");
    await b.goto(`${path}?view=full&tab=transcript`);
  });

  await step("S4.2 A 시작 · B 는 녹음 중에 시작할 수 없다", async () => {
    await dock(a).getByRole("button", { name: "회의 시작" }).click();
    await status(a, "기록 중");
    await status(b, "기록 중");
    // B 화면에 시작·재개 버튼이 없어야 합니다. 있으면 눌렀을 때 거부되고, 5초 뒤에도 A 가 기록 중이어야 합니다.
    const bStart = dock(b).getByRole("button", { name: /^(회의 시작|재개)$/ });
    const visible = await bStart.isVisible().catch(() => false);
    // 스크립트 탭의 B 에겐 버튼이 보이되 비활성입니다 — 그것도 거부입니다. 눌리는 버튼만 눌러 봅니다.
    const enabled = visible && await bStart.isEnabled().catch(() => false);
    note("s4-b-controls-while-a-records", { visible, enabled, dock: await dock(b).innerText().catch(() => "") });
    await snap(b, "교대-B-A녹음중");
    if (enabled) {
      await bStart.click();
      await b.waitForTimeout(5_000);
      await snap(b, "교대-B-시작시도");
    }
    await expect(topBar(a).getByText("기록 중", { exact: true }), "B 가 A 녹음 중에 시작을 누른 뒤에도 A 는 기록 중").toBeVisible();
    await expect(dock(a).getByRole("button", { name: "중지" }), "A 가 녹음 제어를 쥐고 있음").toBeVisible();
    await a.waitForTimeout(enabled ? 15_000 : 20_000);
  });

  await step("S4.3 A 중지 → B 화면 중지됨", async () => {
    await dock(a).getByRole("button", { name: "중지" }).click();
    await status(a, "중지됨");
    await status(b, "중지됨");
    await snap(b, "교대-B-중지됨");
  });

  await step("S4.4 B 재개 → A 화면 기록 중", async () => {
    // W0 web 은 「진행자 · 기록 제어 권한」을 그립니다. B 에게 재개가 안 보이면 server 는 허용하는데 화면이 막는 것입니다.
    const resume = dock(b).getByRole("button", { name: "재개" });
    const visible = await resume.isVisible().catch(() => false);
    note("s4-b-resume-visible", { visible });
    expect(visible, "B 화면에 재개 버튼이 없습니다 — 화면이 비시작자를 막습니다").toBe(true);
    await resume.click();
    await status(b, "기록 중");
    await status(a, "기록 중");
    await b.waitForTimeout(20_000);
    await snap(a, "교대-A-B녹음중");
  });

  await step("S4.5 B 중지 → A 종료", async () => {
    await dock(b).getByRole("button", { name: "중지" }).click();
    await status(b, "중지됨");
    await status(a, "중지됨");
    await endMeeting(a, "교대-end");
    await status(a, "종료됨");
    await status(b, "종료됨");
    await snap(a, "교대-A-종료");
    await snap(b, "교대-B-종료");
  });
});
