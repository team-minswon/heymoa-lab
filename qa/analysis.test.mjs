// node --test qa/analysis.test.mjs — F1.10 실시간 정리·F2.9 검토본·F2.10 요약·F2.11 타임라인·F5 개념 요약 판정이 빠진 것·낡은 것에 빨간지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveProblems, reviewProblems, summaryState, summaryProblems, summaryTextProblems, timelineCount } from "./tests/analysis.ts";

const NAMES = ["박지훈", "이서연", "김민수"];
const item = (kind, content, assignee = null, included = true) => ({ kind, content, assignee, included });
const user = (name) => ({ type: "USER", id: "0QA00000000A1", name });
const full = [
  item("DECISION", "간편 결제는 목요일에 판단한다"),
  item("ACTION_ITEM", "마케팅 팀에 알림 문구 검토 요청", user("박지훈")),
  item("QUESTION", "간편 결제 심사가 목요일까지 끝나나"),
];

test("결정·할 일·질문이 있고 할 일 담당이 참여자 이름이면 문제 0", () => assert.deepEqual(reviewProblems(full, NAMES), []));
test("이슈도 열린 질문으로 센다", () =>
  assert.deepEqual(reviewProblems([...full.slice(0, 2), item("ISSUE", "환불 화면도 바뀌어야 한다")], NAMES), []));
test("결정 없음", () => assert.match(reviewProblems(full.slice(1), NAMES).join(), /결정 없음/));
test("할 일 없음", () => assert.match(reviewProblems([full[0], full[2]], NAMES).join(), /할 일 없음/));
// 열린 질문이 없는 회의도 있다 — 20261008T084419Z 등 F2.9 가 이것 하나로 다섯 번 실패했다. 실패가 아니라 kinds 기록으로만 남긴다
test("이슈·질문이 없어도 문제가 아니다", () => assert.doesNotMatch(reviewProblems(full.slice(0, 2), NAMES).join(), /이슈·질문/));
test("제외한 항목·빈 내용은 없는 것", () => {
  const p = reviewProblems([item("DECISION", "결정", null, false), item("ACTION_ITEM", "  ", user("박지훈")), full[2]], NAMES).join();
  assert.match(p, /결정 없음/);
  assert.match(p, /할 일 없음/);
});
test("담당이 화자 라벨로 남은 할 일", () =>
  assert.match(reviewProblems([...full, item("ACTION_ITEM", "부하 테스트", { type: "SPEAKER_LABEL", noteId: "n", label: "C" })], NAMES).join(), /화자 라벨 1개/));
test("할 일 담당에 참여자 이름이 하나도 없음", () =>
  assert.match(reviewProblems([full[0], item("ACTION_ITEM", "부하 테스트", user("모르는 사람")), full[2]], NAMES).join(), /참여자 이름 담당 없음/));

const summary = (o = {}) => ({
  approvalVersion: 3, status: "SUCCEEDED", stale: false, generation: { approvalVersion: 3, errorCode: null, unavailableReason: null },
  result: { approvalVersion: 3, summary: { statements: [{ title: "출시 준비", explanation: "카드 결제만으로 먼저 출시한다" }], unavailableReason: null } },
  ...o,
});

test("확정 판 이상의 결과가 있으면 done", () => assert.equal(summaryState(summary(), 3), "done"));
test("결과가 확정 전 판이면 아직 wait", () =>
  assert.equal(summaryState(summary({ status: "GENERATING", stale: true, result: { ...summary().result, approvalVersion: 2 } }), 3), "wait"));
test("요청 전·생성 중은 wait", () => {
  assert.equal(summaryState(summary({ status: "NOT_REQUESTED", generation: null, result: null }), 3), "wait");
  assert.equal(summaryState(summary({ status: "GENERATING", result: null }), 3), "wait");
});
test("확정 판의 생성이 FAILED·UNAVAILABLE 로 끝나면 failed", () => {
  assert.equal(summaryState(summary({ status: "FAILED", result: null }), 3), "failed");
  assert.equal(summaryState(summary({ status: "UNAVAILABLE", result: null }), 3), "failed");
});
test("앞 판의 FAILED 는 확정 판의 실패가 아니다", () =>
  assert.equal(summaryState(summary({ status: "FAILED", generation: { approvalVersion: 2 }, result: null }), 3), "wait"));
test("뒤 판이 생성 중이어도 확정 판의 결과가 있으면 done", () =>
  assert.equal(summaryState(summary({ approvalVersion: 4, status: "GENERATING", stale: true }), 3), "done"));

test("회의 낱말을 담은 요약은 문제 0", () => assert.deepEqual(summaryProblems(summary(), ["출시", "결제", "알림"]), []));
test("문장 없음", () =>
  assert.match(summaryProblems(summary({ result: { ...summary().result, summary: { statements: [], unavailableReason: null } } }), ["출시"]).join(), /문장 없음/));
test("요약 불가 사유", () =>
  assert.match(summaryProblems(summary({ result: { ...summary().result, summary: { ...summary().result.summary, unavailableReason: "근거 부족" } } }), ["출시"]).join(), /요약 불가: 근거 부족/));
test("회의 낱말이 하나도 없음", () => assert.match(summaryProblems(summary(), ["알림"]).join(), /회의 낱말\(알림\) 없음/));
test("결과가 없음", () => assert.match(summaryProblems(summary({ result: null }), ["출시"]).join(), /결과 없음/));

// F1.10 실시간 정리 — GET /v1/notes/{id}/proposals 의 proposals
const prop = (kind, content, status = "OPEN") => ({ proposalId: "0RV" + Math.random(), kind, status, content });
test("후보가 있고 겹치지 않으면 문제 0", () =>
  assert.deepEqual(liveProblems([prop("DECISION", "간편 결제는 목요일에 판단한다"), prop("ACTION_ITEM", "알림 문구 검토 요청")]), []));
test("후보 0개", () => assert.match(liveProblems([]).join(), /후보 0개/));
test("같은 유형·같은 내용의 열린 후보 둘은 중복(공백·문장부호 무시)", () =>
  assert.match(liveProblems([prop("ACTION_ITEM", "알림 문구 검토 요청"), prop("ACTION_ITEM", "알림 문구 검토 요청.")]).join(), /열린 후보 1쌍/));
test("닫힌 후보·다른 유형은 중복이 아님", () =>
  assert.deepEqual(liveProblems([prop("ACTION_ITEM", "알림 문구 검토"), prop("ACTION_ITEM", "알림 문구 검토", "CLOSED"), prop("ISSUE", "알림 문구 검토")]), []));

// F2.9 — 내용 빈 항목·담당 없는 할 일
test("내용이 빈 포함 항목은 문제", () => assert.match(reviewProblems([...full, item("DECISION", "  ")], NAMES).join(), /내용 빈 항목 1/));
test("담당 없는 할 일은 문제", () =>
  assert.match(reviewProblems([...full, item("ACTION_ITEM", "환불 화면 수정")], NAMES).join(), /담당 없는 할 일 1\/2/));

// F2.10 요약 — GET /v1/notes/{id}/meeting-review/summary 의 data
const sum = (status, lead) => ({ status, headline: { text: "" }, lead: lead.map((text) => ({ text })), topics: [] });
test("요약 성공·문장 있음·회의 낱말 있음이면 문제 0", () =>
  assert.deepEqual(summaryTextProblems(sum("SUCCEEDED", ["다음 주 출시를 앞두고 결제 화면과 알림 문구를 점검했다."]), ["출시", "결제", "알림"]), []));
test("요약 실패", () => assert.match(summaryTextProblems(sum("FAILED", []), ["출시"]).join(), /요약 상태 FAILED/));
test("성공인데 문장이 비면 문제 — LLM 이 실패해도 성공으로 남던 자리(20261007T120103Z)", () =>
  assert.match(summaryTextProblems(sum("SUCCEEDED", []), ["출시"]).join(), /요약 문장 없음/));
test("회의 낱말이 하나도 없으면 문제", () =>
  assert.match(summaryTextProblems(sum("SUCCEEDED", ["점심 이야기를 했다."]), ["출시", "결제"]).join(), /회의 낱말/));

// F2.11 타임라인 — 「전체 N」은 안건(AGENDA)을 세지 않음(web selectTimeline)
test("타임라인 수는 안건을 뺀 후보 수", () =>
  assert.equal(timelineCount([prop("AGENDA", "출시 준비"), prop("DECISION", "a"), prop("ACTION_ITEM", "b", "CLOSED")]), 2));
