import { test, expect, note, step, WAIT } from "./kit";
import { dock, newMeeting, status } from "./meeting";

// 노트 삭제 D2 가 쓸 노트 — 회의 하나를 녹음·중지하고 끝냅니다. F1 노트는 F2.5 가 확정해 NOTE_APPROVED 가 먼저 나가서 못 씁니다.
const SEC = 45;

test("L1 회의 하나를 녹음하고 끝낸다", async ({ a }) => {
  const id = await step(`L1.1 회의를 만들어 ${SEC}초 녹음하고 중지한다 — 「중지됨」`, async () => {
    const path = await newMeeting(a, "검증");
    await a.goto(`${path}?view=full&tab=transcript`);
    await status(a, "시작 전");
    await dock(a).getByRole("button", { name: "회의 시작" }).click();
    await status(a, "기록 중");
    await expect(a.getByRole("tabpanel", { name: "스크립트" }).getByRole("article").first(), "전사 줄").toBeVisible({ timeout: WAIT.lateLine });
    await a.waitForTimeout(SEC * 1000);
    await dock(a).getByRole("button", { name: "중지" }).click();
    await status(a, "중지됨");
    return path.split("/").pop()!;
  });
  await step("L1.2 종료 POST 를 보낸다 — 2xx", async () => {
    const at = new Date().toISOString();
    const r = await a.request.post(`/v1/notes/${id}/meeting-end`);
    note("lab-notes", { ids: [id], ended: [{ id, at, status: r.status() }] });
    expect(r.status(), `종료 ${id}`).toBeLessThan(300);
  });
});
