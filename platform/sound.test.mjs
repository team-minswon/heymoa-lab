// node --test platform/sound.test.mjs — 관제 영상 아래 「Soniox 화자」 줄의 시각 맞춤.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wordsOnNoteAxis } from "./labdb.mjs";

// 20261006T103517Z F1: 세션 2(offset 118500)의 토큰이 360~10080ms — Soniox 스트림 기준이라 회의 축으로 안 옮기면 세션 1 위에 겹쳐 그려지고 세션 2 칸은 빕니다.
const S = [{ offsetMs: 0 }, { offsetMs: 118500 }];
test("둘째 세션 토큰을 그 세션 offset 만큼 옮긴다", () =>
  assert.deepEqual(wordsOnNoteAxis([[120, 500, "1", 1], [360, 900, "2", 2], [10000, 10080, "1", 2]], S),
    [[120, 500, "1", 1], [118860, 119400, "2", 2], [128500, 128580, "1", 2]]));
test("이미 회의 축이면 그대로 둔다(세션 시작보다 앞선 토큰이 하나도 없음)", () =>
  assert.deepEqual(wordsOnNoteAxis([[118860, 119400, "2", 2]], S), [[118860, 119400, "2", 2]]));
test("세션 순번이 세션 목록 밖이면 그대로", () => assert.deepEqual(wordsOnNoteAxis([[5, 9, "1", 3]], S), [[5, 9, "1", 3]]));
test("빈 목록·words 없음", () => { assert.deepEqual(wordsOnNoteAxis([], S), []); assert.deepEqual(wordsOnNoteAxis(undefined, S), undefined); });
test("뒤 세션이 앞 세션보다 길어도(토큰이 offset 을 넘어도) 옮긴다", () =>
  assert.deepEqual(wordsOnNoteAxis([[200, 400, "1", 2], [30000, 30500, "1", 2]], [{ offsetMs: 0 }, { offsetMs: 20000 }]),
    [[20200, 20400, "1", 2], [50000, 50500, "1", 2]]));
