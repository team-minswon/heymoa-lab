import { test, expect, note, step, RUN, WAIT } from "./kit";
import { writeFileSync } from "node:fs";
import { dock, newMeeting, status } from "./meeting";

// lab 검증(APP-751·752·711) — 회의 QA_N 개를 차례로 QA_REC_SEC 초씩 녹음·중지하고,
// QA_END=all 이면 종료 POST 를 한꺼번에 보냅니다(분석 요청이 몰리게). none 이면 중지된 채 둡니다.
const N = Number(process.env.QA_N ?? 1);
const SEC = Number(process.env.QA_REC_SEC ?? 45);
const END = process.env.QA_END ?? "all";

test("L1 회의 여러 개를 녹음하고 한꺼번에 끝낸다", async ({ a }) => {
  test.setTimeout((N * (SEC + 120) + 180) * 1000);
  const ids: string[] = [];
  // 단계 id 는 N 과 무관하게 L1.1·L1.2 — 파서·관제·report 가 정적 id 로 맞춥니다.
  await step(`L1.1 회의 ${N}개를 차례로 만들어 ${SEC}초씩 녹음하고 중지`, async () => {
    for (let i = 0; i < N; i++) {
      const path = await newMeeting(a, `검증 ${i + 1}`);
      await a.goto(`${path}?view=full&tab=transcript`);
      await status(a, "시작 전");
      await dock(a).getByRole("button", { name: "회의 시작" }).click();
      await status(a, "기록 중");
      await expect(a.getByRole("tabpanel", { name: "스크립트" }).getByRole("article").first(), "전사 줄").toBeVisible({ timeout: WAIT.lateLine });
      await a.waitForTimeout(SEC * 1000);
      await dock(a).getByRole("button", { name: "중지" }).click();
      await status(a, "중지됨");
      ids.push(path.split("/").pop()!);
    }
  });
  const ended = await step(`L1.2 종료 POST 를 한꺼번에 (${END})`, async () => {
    if (END !== "all") return [];
    return Promise.all(ids.map(async (id) => {
      const at = new Date().toISOString();
      const r = await a.request.post(`/v1/notes/${id}/meeting-end`);
      return { id, at, status: r.status() };
    }));
  });
  writeFileSync(`${RUN}/lab-notes.json`, JSON.stringify({ ids, ended }, null, 2));
  note("lab-notes", { ids, ended });
  for (const e of ended) expect(e.status, `종료 ${e.id}`).toBeLessThan(300);
});
