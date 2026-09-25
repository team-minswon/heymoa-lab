import { test, expect, snap, note, step, WAIT, WS } from "./kit";
import type { Page } from "@playwright/test";

// 초대 — 두 번째 사람이 워크스페이스에 들어오는 길. A(ADMIN)가 매번 새 워크스페이스를 만들고(seed 가 행을 지우지 않아도 되게)
// 기존 사용자 B 를 초대, B 가 알림 벨에서 인앱으로 수락합니다. 새 사용자는 Google OAuth 가 필요해 기존 사용자로 합니다.
// 라벨은 web d313497 의 workspace-sidebar·create-workspace-dialog·settings-dialog·members-settings·notification-bell.
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(5, 19);
const B_EMAIL = "qa-b@lab.invalid";

async function openMembers(a: Page) {
  await a.getByRole("button", { name: "워크스페이스 전환" }).click();
  await a.getByRole("menuitem", { name: "워크스페이스 설정" }).click();
  await a.getByRole("navigation", { name: "설정" }).getByRole("button", { name: "멤버", exact: true }).click();
}

test("I1 초대 — A 가 새 워크스페이스에 B 를 초대하고 B 가 알림에서 수락한다", async ({ a, b }) => {
  const name = `QA 초대 ${stamp()}`;
  const ws = await step("I1.1 워크스페이스", async () => {
    await a.goto(`/w/${WS}`);
    await a.getByRole("button", { name: "워크스페이스 전환" }).click();
    await a.getByRole("menuitem", { name: "새 워크스페이스" }).click();
    await a.getByLabel("워크스페이스 이름").fill(name);
    await a.getByRole("dialog").getByRole("button", { name: "만들기" }).click();
    await a.waitForURL((u) => /^\/w\/[^/]+/.test(u.pathname) && !u.pathname.startsWith(`/w/${WS}`), { timeout: WAIT.state });
    const id = new URL(a.url()).pathname.split("/")[2];
    note("ws", { name, id });
    await snap(a, "워크스페이스");
    return id;
  });

  await step("I1.2 초대", async () => {
    await openMembers(a);
    await a.getByLabel("초대할 이메일").fill(B_EMAIL);
    const created = a.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(`/v1/workspaces/${ws}/invitations`), { timeout: WAIT.state });
    await a.getByRole("button", { name: "초대", exact: true }).click();
    const r = await created;
    const body = await r.json().catch(() => null);
    note("invite", { status: r.status(), invitationId: body?.data?.invitationId ?? null });
    expect(r.status(), "초대 생성 응답").toBe(201);
    // 대기 중인 초대에 B 가 보여야 합니다(멤버 행의 역할 칸은 아직 없음).
    await expect(a.getByText(B_EMAIL).first()).toBeVisible({ timeout: WAIT.state });
    await snap(a, "초대");
  });

  await step("I1.4 B 수락", async () => {
    await b.goto(`/w/${WS}`);
    // 안 읽은 수가 붙은 벨 = 알림을 불러온 뒤(수화 전에 누르면 메뉴가 안 열립니다 — 20260925T140658Z).
    await b.getByRole("button", { name: /^알림 \d+건 안 읽음$/ }).click({ timeout: WAIT.state });
    await snap(b, "알림");
    // 이번 워크스페이스 이름이 든 알림의 「수락」만 누릅니다 — 지난 실행의 초대 알림이 남아 있을 수 있습니다.
    const accepted = b.waitForResponse((r) => r.request().method() === "POST" && /\/v1\/invitations\/[^/]+\/accept$/.test(r.url()), { timeout: WAIT.state });
    await b.getByText(name, { exact: true }).locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "수락", exact: true }).click({ timeout: WAIT.state });
    const r = await accepted;
    note("accept", { status: r.status() });
    expect(r.status(), "수락 응답").toBe(200);
    await expect(b.getByText(name, { exact: true }).locator("xpath=ancestor::*[.//*[normalize-space(text())='수락함']][1]"), "알림이 수락함으로 바뀜").toBeVisible({ timeout: WAIT.state });
    await snap(b, "수락");
  });

  await step("I1.5 멤버 확인", async () => {
    await a.goto(`/w/${ws}`);
    await openMembers(a);
    // 멤버 행에만 역할 칸이 있습니다(대기 중인 초대 행은 칩). 새로고침 없이 다시 연 A 의 목록에 이서연이 멤버로.
    await expect(a.getByRole("combobox", { name: `이서연(${B_EMAIL}) 역할` }), "A 의 멤버 목록에 이서연").toBeVisible({ timeout: WAIT.state });
    await snap(a, "멤버");
  });
});
