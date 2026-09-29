import { test, expect, note, step, RUN, WAIT } from "./kit";
import { existsSync, readFileSync } from "node:fs";
import { dock, newMeeting, status } from "./meeting";

// 노트 삭제(APP-711 · APP-759). server·S3·ai 에서 정말 사라졌는지는 화면이 못 보므로 run.sh 뒤 check.sh 가 봅니다(db-deleted:D1).
// D2 는 같은 실행의 L1 노트(lab-verify, QA_END=all)를 씁니다 — F1 노트는 F2.5 가 승인해 NOTE_APPROVED 가 먼저 나갑니다.
// 파일 이름 순서로 flow → lab-verify → note-delete 가 돕니다.

const events = () => (existsSync(`${RUN}/events.jsonl`) ? readFileSync(`${RUN}/events.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const idOf = (url: string) => new URL(url, "http://x").pathname.split("/").pop()!;

test("D1 분석 전 노트를 지운다 — 204 (server·S3·ai 0 은 db-deleted:D1)", async ({ a }) => {
  const id = await step("D1.1 회의를 만들어 녹음하고 중지한다 — 종료하지 않아 분석 요청이 없다", async () => {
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

test("D2 분석이 끝난 노트는 못 지운다 — 409 NOTE_ANALYZED, 노트 그대로", async ({ a }) => {
  const l1 = events().filter((e) => e.kind === "note" && e.test === "L1").map((e) => idOf(e.url));
  const ended = events().some((e) => e.kind === "lab-notes" && e.ended?.length);
  test.skip(!l1.length || !ended, "L1 을 따름 — 이 실행에 종료한 L1 노트가 없음(lab-verify, QA_END=all)");
  const id = l1[0];
  await step("D2.1 L1 노트의 분석이 끝나 검토본이 생길 때까지 기다린다", async () => {
    // 삭제를 막는 조건이 곧 검토본(meeting_reviews)이 있음입니다(AnalyzedNoteDeletionGuard). 그 전에 지우면 204 로 사라집니다.
    await expect.poll(async () => (await a.request.get(`/v1/notes/${id}/meeting-review`)).status(), { timeout: WAIT.analysisDone, intervals: [5_000] }).toBe(200);
  });
  await step("D2.2 지운다 — 409 NOTE_ANALYZED 이고 노트가 그대로다", async () => {
    const r = await a.request.delete(`/v1/notes/${id}`);
    const body = await r.json().catch(() => null);
    note("delete", { id, status: r.status(), code: body?.error?.code ?? null });
    expect(r.status(), "삭제 응답").toBe(409);
    expect(body?.error?.code, "오류 코드").toBe("NOTE_ANALYZED");
    expect((await a.request.get(`/v1/notes/${id}`)).status(), "지운 뒤 노트 조회").toBe(200);
    expect((await a.request.get(`/v1/notes/${id}/meeting-review`)).status(), "지운 뒤 검토본 조회").toBe(200);
  });
});
