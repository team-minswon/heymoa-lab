// node --test qa/resume.test.mjs — F3.4 이어받기 판정이 잘못된 대역(재질문·처음부터 재생·중복)에 빨간지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resumeProblems } from "./tests/resume.ts";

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
