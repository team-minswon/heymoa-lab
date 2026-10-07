import { test, expect, note, step, WAIT } from "./kit";
import { dock, newMeeting, status } from "./meeting";

// 노트 삭제(APP-711). 지운 뒤 server·S3·ai 에서 정말 사라졌는지는 화면이 못 보므로 run.sh 뒤 check.sh 가 봅니다(db-deleted:D1) —
// 아웃박스 → 진짜 SQS(ministack) → ai 정리, 진짜 S3 삭제까지 한 번에 지나는 길이라 랩에 둡니다.
// 분석 끝난 노트의 409 NOTE_ANALYZED(옛 D2)는 server DeleteNoteServiceIT 가 지켜서 뺐습니다 — 번호 D2 는 비워 둡니다.

const idOf = (url: string) => new URL(url, "http://x").pathname.split("/").pop()!;

test("D1 분석 전 노트를 지운다 — 204 (server·S3·ai 0 은 db-deleted:D1)", async ({ a }) => {
  const id = await step("D1.1 회의를 만들어 몇 초만 녹음하고 중지한다 — 종료하지 않아 화자 분리·분석 요청이 없다", async () => {
    const path = await newMeeting(a, "삭제");
    await a.goto(`${path}?view=full&tab=transcript`);
    await status(a, "시작 전");
    await dock(a).getByRole("button", { name: "회의 시작" }).click();
    await status(a, "기록 중");
    // 전사 줄이 섰으면 server 에 세션·전사가, S3 에 소리가 들어간 것 — 지울 것이 있어야 0 이 뜻을 가집니다.
    await expect(a.getByRole("tabpanel", { name: "스크립트" }).getByRole("article").first(), "전사 줄").toBeVisible({ timeout: WAIT.lateLine });
    await a.waitForTimeout(5_000);
    await dock(a).getByRole("button", { name: "중지" }).click();
    await status(a, "중지됨");
    return idOf(path);
  });
  await step("D1.2 노트를 지운다 — 204", async () => {
    const r = await a.request.delete(`/v1/notes/${id}`);
    note("delete", { id, status: r.status() });
    expect(r.status(), "삭제 응답").toBe(204);
  });
});
