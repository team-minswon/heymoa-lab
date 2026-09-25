// lab 의 시각 표시는 한국 시간 — 보는 쪽 시간대를 바꿔도 같아야 합니다.
// usage: for tz in UTC America/Los_Angeles Asia/Seoul; do TZ=$tz node --test platform/time.test.mjs; done
import { test } from "node:test";
import assert from "node:assert/strict";
import { kst, kstLog, kstText, lineTime, when } from "../ui/src/lib/time.ts";

test("화면 when · kst", () => {
  // 390 폭에서 `09-` / `25 11:56` 처럼 갈라지지 않게 — 하이픈 뒤 WORD JOINER, 사이 NBSP.
  assert.equal(when("2026-09-25T02:56:38.754Z"), "09-25 11:56");
  assert.equal(when("2026-09-24T14:59:59.999Z"), "09-24 23:59");
  assert.deepEqual(kst("2026-09-24T15:00:00.000Z"), { day: "09-25", time: "00:00:00" });
  assert.equal(when("2026-09-24T00:19:19Z"), "09-24 09:19");
  assert.equal(when("x"), "—");
  assert.equal(kst("x"), null);
});

test("QA 로그 탭의 docker 접두 · events.jsonl 의 at", () => {
  assert.deepEqual(kstLog([
    "2026-09-24T14:59:59.900123456Z 2026-09-24T14:59:59.899Z  INFO a",
    "2026-09-24T14:59:59.950000000Z b",
    "2026-09-24T15:00:00.1Z c",
    "Error response from daemon: No such container",
    '{"at":"2026-09-25T02:56:51.445Z","kind":"http","who":"A"}',
    '{"kind":"x","at":"2026-09-25T02:56:51.445Z"}',
  ]), [
    "09-24 23:59:59.900 2026-09-24T14:59:59.899Z  INFO a",
    "09-24 23:59:59.950 b",
    "09-25 00:00:00.100 c",
    "Error response from daemon: No such container",
    '09-25 11:56:51.445 {"kind":"http","who":"A"}',
    '{"kind":"x","at":"2026-09-25T02:56:51.445Z"}',
  ]);
});

test("note 의 UTC 는 보일 때만 KST · 로그 창 줄 시각", () => {
  // 찾기·복사가 맞도록 when 은 평범한 글자(줄바꿈 방지 문자 없음)
  assert.ok(!/[\u2060\u00a0]/.test(when("2026-09-25T02:56:38.754Z")));
  assert.equal(kstText("SIGTERM 2026-09-25T02:52:22Z"), "SIGTERM 09-25 11:52:22");
  assert.equal(kstText("취소 · a@b"), "취소 · a@b");
  assert.equal(lineTime("2026-09-24T14:59:59.900123456Z b"), Date.parse("2026-09-24T14:59:59.900Z"));
  assert.equal(lineTime('{"at":"2026-09-25T02:56:51.445Z","kind":"http"}'), Date.parse("2026-09-25T02:56:51.445Z"));
  assert.equal(lineTime("no stamp"), null);
});

test("관제 서버 · CLI 의 kst", async () => {
  const { kst: box } = await import("./labdb.mjs");
  assert.equal(box("2026-09-25T02:56:38.754Z"), "09-25 11:56");
  assert.equal(box("2026-09-23T16:00:49.771000+00:00"), "09-24 01:00");
  assert.equal(box("2026-09-24T15:00:00.000Z"), "09-25 00:00");
  assert.equal(box(null), "—");
  assert.equal(box("x"), "—");
});
