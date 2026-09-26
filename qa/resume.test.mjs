// node --test qa/resume.test.mjs — F3.4 이어받기 판정이 잘못된 대역(재질문·처음부터 재생·중복)에 빨간지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resumeProblems, endedBeforeReopen, reopenState } from "./tests/resume.ts";

const ok = { turnId: "T1", postsAfterReopen: 0, activeTurnId: "T1", cursor: "1727-3", afters: ["1727-3"],
  prefix: "결정 1. 출시일은", final: "결정 1. 출시일은 10월 2일로 정했습니다. 할 일 …", stored: "결정 1. 출시일은 10월 2일로 정했습니다. 할 일 …" };

test("바른 이어받기는 문제 0", () => assert.deepEqual(resumeProblems(ok), []));
test("다시 연 뒤 새 POST — 재질문", () => assert.match(resumeProblems({ ...ok, postsAfterReopen: 1 }).join(), /재질문/));
test("after 없이 처음부터 재생", () => assert.match(resumeProblems({ ...ok, afters: [null] }).join(), /처음부터/));
test("다시 연 뒤 events 요청 없음", () => assert.match(resumeProblems({ ...ok, afters: [] }).join(), /events 요청이 없음/));
test("GET 이 다른 턴을 줌", () => assert.match(resumeProblems({ ...ok, activeTurnId: null }).join(), /activeTurn/));
test("앞부분이 두 번 — 재생이 앞 조각을 다시 그림", () => {
  const dup = "결정 1. 출시일은 결정 1. 출시일은 10월 2일로 정했습니다.";
  assert.match(resumeProblems({ ...ok, final: dup, stored: dup }).join(), /중복/);
});
test("화면과 저장본이 다름 — 누락", () => assert.match(resumeProblems({ ...ok, stored: "결정 1. 출시일은 10월 2일로" }).join(), /누락/));

// 20260925T152222Z: 답이 14.7초에 끝나 다시 연 GET /messages(15:26:58.164)가 이미 굳은 턴(lastTurn COMPLETED, 15:26:56.342)을 받음 — 이어받기를 판정할 수 없는 경우
// 20260925T153159Z: 도는 턴의 GET /messages 에도 안 굳은 답이 messages 에 실림 — 「답이 있다」로는 끝났는지 못 가림
const done = { ...ok, activeTurnId: null, cursor: null, afters: [], lastTurnStatus: "COMPLETED" };
test("다시 열기 전에 굳은 턴은 판정 불가", () => assert.equal(endedBeforeReopen(done), true));
test("activeTurn 이 비었는데 턴이 굳지 않았으면 판정 불가가 아니다(답 조각이 있어도)", () =>
  assert.equal(endedBeforeReopen({ ...done, lastTurnStatus: null, answeredAtReopen: true }), false));
test("실패로 끝난 턴은 판정 불가가 아니다", () => assert.equal(endedBeforeReopen({ ...done, lastTurnStatus: "FAILED" }), false));
test("턴이 도는 중이면 판정 불가가 아니다", () => assert.equal(endedBeforeReopen({ ...ok, lastTurnStatus: null }), false));

// 진짜 업체 응답(20260925T152222Z trace 에서 뜬 다시 연 뒤 첫 GET) — flow.spec 이 쓰는 reopenState 로 읽으면 판정 불가 경로를 탑니다.
test("진짜 GET: 굳은 턴(lastTurn COMPLETED, activeTurn null)은 판정 불가", () => {
  const f = JSON.parse(readFileSync(new URL("./fixtures/20260925T152222Z/f34-reopen-get.json", import.meta.url)));
  const s = reopenState(f.data, f.turnId);
  assert.deepEqual(s, { activeTurnId: null, cursor: null, lastTurnStatus: "COMPLETED" });
  assert.equal(endedBeforeReopen({ ...ok, turnId: f.turnId, ...s }), true);
  assert.equal(endedBeforeReopen({ ...ok, ...reopenState(f.data, "다른턴") }), false);
});

// 사용자 09-26: 다시 연 화면이 굳은 답만 그리면 「이어받는 그림」이 없다 — 네트워크가 맞아도 실패입니다.
test("다시 연 화면에 흐르는 답이 없음 — 굳은 답만", () => assert.match(resumeProblems({ ...ok, streamingAtReopen: false }).join(), /흐르는 답/));
test("흐르는 답이 보였으면 문제 없음", () => assert.deepEqual(resumeProblems({ ...ok, streamingAtReopen: true }), []));

// F4 대화 흐름: 새 대화 → 기록 → 앞 대화를 골라 이어 쓰기 → 새로고침. 틀린 대역마다 빨강.
import { historyProblems } from "./tests/resume.ts";
const h = { first: "C1", fresh: "C2", listed: ["C2", "C1", "C0"], followup: "C1", answersAfterReload: 2, listedAfter: ["C1", "C2", "C0"] };
test("바른 대화 흐름은 문제 0", () => assert.deepEqual(historyProblems(h), []));
test("새 대화가 앞 대화에 이어 씀", () => assert.match(historyProblems({ ...h, fresh: "C1" }).join(), /새 대화/));
test("기록에 앞 대화가 없음", () => assert.match(historyProblems({ ...h, listed: ["C2"] }).join(), /기록에 앞 대화/));
test("기록 맨 위가 방금 쓴 대화가 아님", () => assert.match(historyProblems({ ...h, listed: ["C1", "C2"] }).join(), /맨 위/));
test("기록에서 고른 대화가 아닌 곳으로 질문이 감", () => assert.match(historyProblems({ ...h, followup: "C3" }).join(), /다른 대화/));
test("이어 쓴 뒤 새로고침하면 앞 답이 빠짐", () => assert.match(historyProblems({ ...h, answersAfterReload: 1 }).join(), /앞 답/));
test("이어 쓴 대화가 기록 맨 위로 안 올라옴", () => assert.match(historyProblems({ ...h, listedAfter: ["C2", "C1"] }).join(), /올라오지/));
test("다시 연 뒤 흐르는 답이 한 번도 안 늘고 굳음 — 흐름이 아니라 한 번에 그림", () =>
  assert.match(resumeProblems({ ...ok, streamingAtReopen: true, grewWhileStreaming: false }).join(), /흐르며 늘지/));
test("흐르며 늘었으면 문제 0", () => assert.deepEqual(resumeProblems({ ...ok, streamingAtReopen: true, grewWhileStreaming: true }), []));
