import { expect, note, WAIT, RUN, WS } from "./kit";
import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";

// 회의 하나를 만들고 끝내는 공용 동작 — flow·special·note-delete 가 같이 씁니다.
export const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(5, 19);
export const topBar = (p: Page) => p.locator('[data-slot="note-top-bar"]').first();
export const dock = (p: Page) => p.getByLabel("녹음 제어");
export const status = (p: Page, s: string) => expect(topBar(p).getByText(s, { exact: true })).toBeVisible({ timeout: WAIT.state });

/** 원고(audio/lines-v2.txt)의 세 목소리를 처음 말하는 순서대로 — Yuna=이서연, Reed=박지훈(A, 노트를 만든 사람), Rocko=김민수(seed C1).
 *  참여자 수가 pyannote maxSpeakers 가 되므로(server DiarizeOptions.forMeeting) 셋을 다 넣어야 셋째 목소리가 남에게 안 붙습니다. */
export const PEOPLE = ["이서연", "박지훈", "김민수"] as const;

/** 정보 탭의 참여자 고르기로 이름들을 더하고 저장합니다(노트를 만든 A 는 이미 참여자). */
export async function addParticipants(p: Page, names: readonly string[]) {
  for (const name of names) {
    await p.getByRole("combobox", { name: "참여자 선택" }).click();
    await p.getByLabel("이름이나 이메일로 참여자 검색").fill(name);
    await p.getByRole("option", { name: new RegExp(name) }).click();
    await p.keyboard.press("Escape");
  }
  await p.getByRole("button", { name: "변경 저장" }).click();
  await expect(p.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
}

/** 스크립트 탭에서 화자 분리 결과(줄마다 「화자 X 화자 지정」)가 서면, 처음 말한 화자부터 PEOPLE 순서로 참여자를 붙입니다. 붙인 이름들. */
export async function assignSpeakers(p: Page, names: readonly string[] = PEOPLE) {
  const panel = p.getByRole("tabpanel", { name: "스크립트" });
  const unnamed = panel.getByRole("combobox", { name: /^화자 \S+ 화자 지정$/ });
  const assigned: string[] = [];
  for (const name of names) {
    if ((await unnamed.count()) === 0) break;
    const before = await unnamed.count();
    await unnamed.first().click();
    await p.getByRole("option", { name: new RegExp(name) }).click();
    // 개별 지정이 남은 화자면 확인을 묻습니다 — 새 노트라 보통 안 뜨지만 뜨면 누릅니다.
    const confirm = p.getByRole("button", { name: "모든 발화에 적용" });
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await expect.poll(() => unnamed.count(), { timeout: 15_000 }).toBeLessThan(before);
    await expect(panel.getByRole("combobox", { name: `${name} 화자 지정` }).first()).toBeVisible();
    assigned.push(name);
  }
  return { assigned, left: await unnamed.count() };
}

/** 회의를 끝낸 노트의 스크립트에 화자 칸이 설 때까지 기다려 화자 라벨들(중복 없이). 안 서면 null. */
export async function speakerLabels(p: Page, path: string, wait: number) {
  await p.goto(`${path}?view=full&tab=transcript`);
  const speakers = p.getByRole("tabpanel", { name: "스크립트" }).getByRole("combobox", { name: /화자 지정/ });
  if (!(await speakers.first().waitFor({ timeout: wait }).then(() => true, () => false))) return null;
  return [...new Set(await speakers.allInnerTexts())];
}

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
  // 녹음 전에 원고의 세 사람을 다 넣습니다 — 사람이 하는 순서이고, 참여자 수가 화자 분리의 화자 상한입니다.
  await addParticipants(a, PEOPLE.filter((n) => n !== "박지훈"));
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

