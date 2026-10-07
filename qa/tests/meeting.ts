import { expect, note, WAIT, RUN, WS } from "./kit";
import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";

// 회의 하나를 만들고 끝내는 공용 동작 — special·lab-verify·note-delete 가 같이 씁니다.
export const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(5, 19);
export const topBar = (p: Page) => p.locator('[data-slot="note-top-bar"]').first();
export const dock = (p: Page) => p.getByLabel("녹음 제어");
export const status = (p: Page, s: string) => expect(topBar(p).getByText(s, { exact: true })).toBeVisible({ timeout: WAIT.state });

export async function newMeeting(a: Page, title: string) {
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
export async function endMeeting(p: Page, file: string) {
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

