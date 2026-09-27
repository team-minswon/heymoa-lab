import { test, expect, snap, note, step, waited, mail, MAIL, WAIT, WS, RUN } from "./kit";
import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";

// 초대 — 두 번째 사람이 워크스페이스에 들어오는 길. A(ADMIN)가 매번 새 워크스페이스를 만들고(seed 가 행을 지우지 않아도 되게)
// 기존 사용자 B 를 초대, B 가 알림 벨에서 인앱으로 수락합니다. 새 사용자는 Google OAuth 가 필요해 기존 사용자로 합니다.
// 라벨은 web d313497 의 workspace-sidebar·create-workspace-dialog·settings-dialog·members-settings·notification-bell.
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(5, 19);
const B_EMAIL = "qa-b@lab.invalid";

// 수화 전에 누르면 메뉴가 안 열립니다(20260925T143307Z) — 항목이 보일 때까지 다시 누릅니다.
async function menu(a: Page, item: string) {
  await expect(async () => {
    await a.getByRole("button", { name: "워크스페이스 전환" }).click();
    await expect(a.getByRole("menuitem", { name: item })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: WAIT.state });
  await a.getByRole("menuitem", { name: item }).click();
}

async function openMembers(a: Page) {
  await menu(a, "워크스페이스 설정");
  await a.getByRole("navigation", { name: "설정" }).getByRole("button", { name: "멤버", exact: true }).click();
}

test("I1 초대 — A 가 새 워크스페이스에 B 를 초대하고 B 가 알림에서 수락한다", async ({ a, b }) => {
  const name = `QA 초대 ${stamp()}`;
  const ws = await step("I1.1 A 가 새 워크스페이스를 만든다", async () => {
    await a.goto(`/w/${WS}`);
    await menu(a, "새 워크스페이스");
    await a.getByLabel("워크스페이스 이름").fill(name);
    await a.getByRole("dialog").getByRole("button", { name: "만들기" }).click();
    await a.waitForURL((u) => /^\/w\/[^/]+/.test(u.pathname) && !u.pathname.startsWith(`/w/${WS}`), { timeout: WAIT.state });
    const id = new URL(a.url()).pathname.split("/")[2];
    note("ws", { name, id });
    await snap(a, "워크스페이스");
    return id;
  });

  let since = 0;
  await step("I1.2 A 가 멤버 설정에서 B 이메일로 초대를 보낸다", async () => {
    await openMembers(a);
    since = Date.now();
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

  // 메일(6b). 발송을 켠 env 에서만 — 받는 쪽은 ministack(가드 셋, L-158). 링크는 origin 과 열림까지만 봅니다:
  // B 로 열면 web 의 초대 화면이 토큰으로 바로 수락해 버려(invite-landing) 인앱 수락(I1.4)을 못 봅니다.
  if (!MAIL) {
    test.info().annotations.push({ type: "건너뜀", description: "I1.3 발송 꺼짐" });
    note("mail-skip", { reason: "발송 꺼짐" });
  } else await step("I1.3 B 에게 초대 메일이 오고 링크가 이 환경 주소다", async () => {
    let got: Awaited<ReturnType<typeof mail>> = [];
    await waited("mail", (ms) => expect.poll(async () => (got = await mail(B_EMAIL, since)).length, { timeout: ms, intervals: [1_000] }).toBeGreaterThan(0));
    const m = got[0];
    const link = /https?:\/\/[^\s"'<>]+\/invite\?token=[^\s"'<>]+/.exec(m?.BodyText ?? "")?.[0];
    const host = link ? new URL(link).origin : null;
    const rec = { id: m?.MessageId ?? null, to: B_EMAIL, subject: m?.Subject ?? null, host };
    note("mail", rec);
    writeFileSync(`${RUN}/mail.json`, JSON.stringify(rec, null, 2));   // 토큰 링크는 안 씁니다
    expect(got.length, "B 앞으로 이 단계 뒤에 온 메일").toBe(1);
    expect(B_EMAIL.endsWith(".invalid"), "받는 주소는 .invalid").toBe(true);
    expect(m.Subject ?? "", "제목에 이번 워크스페이스").toContain(name);
    expect(host, "링크 origin = QA_BASE_URL").toBe(new URL(process.env.QA_BASE_URL!).origin);
    // web 은 SPA 라 /invite 는 토큰이 무엇이든 200 입니다. 토큰이 살아 있는지는 A(다른 이메일)로 accept-by-token 을 불러 봅니다:
    // 서버는 토큰(없음 404·만료·처리됨 409)을 먼저 보고 이메일을 뒤에 봐서, 살아 있는 B 의 토큰이면 403 EMAIL_MISMATCH 이고 아무것도 안 바뀝니다.
    const probe = async (token: string) => { const r = await a.request.post("/v1/invitations/accept-by-token", { data: { token } }); return `${r.status()} ${(await r.json().catch(() => null))?.error?.code}`; };
    expect(await probe("qa-bogus"), "없는 토큰은 없는 초대(대조)").toBe("404 INVITATION_NOT_FOUND");
    expect(await probe(new URL(link!).searchParams.get("token")!), "메일 속 토큰 = 살아 있는 B 의 초대").toBe("403 INVITATION_EMAIL_MISMATCH");
  });

  await step("I1.4 B 가 알림에서 초대를 수락한다", async () => {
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

  await step("I1.5 A 의 멤버 목록에 B(이서연)가 보인다", async () => {
    await a.goto(`/w/${ws}`);
    await openMembers(a);
    // 멤버 행에만 역할 칸이 있습니다(대기 중인 초대 행은 칩). 새로고침 없이 다시 연 A 의 목록에 이서연이 멤버로.
    await expect(a.getByRole("combobox", { name: `이서연(${B_EMAIL}) 역할` }), "A 의 멤버 목록에 이서연").toBeVisible({ timeout: WAIT.state });
    await snap(a, "멤버");
  });

  // 초대 워크스페이스는 실행마다 쌓이고 안 지웁니다. 첫 화면(/ 의 「대시보드로 이동」·로그인 뒤 이동)은 web 의 pickWorkspaceId —
  // 마지막으로 연 것(localStorage), 없으면 서버 목록의 첫 항목(합류 순)입니다. 기억을 지운 두 사람 모두 W001 이어야 합니다.
  await step("I1.6 처음 들어오면 A·B 둘 다 원래 워크스페이스(W001)로 간다", async () => {
    for (const [who, p] of [["A", a], ["B", b]] as const) {
      await p.evaluate(() => localStorage.removeItem("heymoa:last-workspace"));
      await p.goto("/");
      await expect(p.getByRole("link", { name: "대시보드로 이동" }).first(), `${who} 의 첫 화면 = W001`).toHaveAttribute("href", `/w/${WS}`, { timeout: WAIT.state });
    }
    await snap(b, "첫 화면");
  });
});
