// 테스트·단계 id(`F1.8`)가 저장·비교·카탈로그까지 가는지. 임시 DB 에서만 돕니다.
//   node --test platform/qa-ids.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as L from "./labdb.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIX = join(ROOT, "qa", "fixtures", "20260925T025221Z", "result.json");
const tmp = () => mkdtempSync(join(tmpdir(), "qa-ids-"));
const freshDb = () => L.openDb(join(tmp(), "lab.db"));

// Playwright JSON reporter 모양 — 테스트마다 결과 하나.
const result = (tests, start = "2026-09-25T00:00:00.000Z") => ({
  stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0, duration: 1000 },
  suites: [{ specs: tests.map(([title, steps, status = "passed", errors = []]) => ({
    title, tests: [{ results: [{ status, duration: steps.reduce((a, s) => a + (s.duration ?? 1000), 0), startTime: start, errors,
      steps: steps.map(([t, st = "passed", msg]) => ({ title: t, duration: 1000, ...(st === "failed" ? { error: { message: msg ?? "Error: x" } } : {}) })) }] }],
  })) }],
});
const finish = (db, id, res, events = []) => {
  const dir = tmp();
  writeFileSync(join(dir, "result.json"), JSON.stringify(res));
  writeFileSync(join(dir, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n"));
  db.prepare("INSERT INTO qa_runs (id, slot, combo, specs, status, started_at) VALUES (?,1,'smoke','[]','running',?)").run(id, "2026-09-25T00:00:00Z");
  L.qaFinish(db, id, res.suites[0].specs.some((s) => s.tests[0].results[0].status !== "passed") ? 1 : 0, dir);
  return db.prepare("SELECT * FROM qa_steps WHERE run_id = ? ORDER BY test, idx").all(id);
};
// 025221Z 에 id 제목을 입힙니다(옛 실행 → 새 스펙).
const withIds = () => {
  const r = JSON.parse(readFileSync(FIX, "utf8"));
  const walk = (s) => { for (const x of s.suites ?? []) walk(x); for (const sp of s.specs ?? []) {
    const id = sp.title.startsWith("대표 동선 1") ? "F1" : "F2";
    sp.title = `${id} ${sp.title}`;
    for (const t of sp.tests) for (const res of t.results) (res.steps ?? []).forEach((st, i) => (st.title = `${id}.${i + 1} ${st.title}`));
  } };
  r.suites.forEach(walk);
  return r;
};
const newFailures = (cur, base) => {
  const { steps, baseline } = L.alignSteps(cur, base);
  const by = new Map(baseline.map((b) => [b.key, b]));
  return steps.filter((s) => s.idx >= 0 && s.status === "failed" && by.get(s.key)?.status === "passed").map((s) => s.title);
};

test("1 step_id 가 채워진다", () => {
  const rows = finish(freshDb(), "20260925T025221Z", withIds());
  assert.deepEqual(rows.map((r) => r.step_id), ["F1", "F1.1", "F2"]);
});

test("2 error 에 넷째 줄 ?session=expired 가 남는다 (ANSI 없이, 20줄·2000자 안)", () => {
  const rows = finish(freshDb(), "20260925T025221Z", withIds());
  const e = rows.find((r) => r.step_id === "F1.1").error;
  assert.match(e, /\?session=expired/);
  assert.doesNotMatch(e, /\x1b/);
  assert.ok(e.split("\n").length <= 20 && e.length <= 2000);
  // 테스트 수준 에러(동선 2 의 throw)는 idx -1 행에
  assert.match(rows.find((r) => r.step_id === "F2").error, /동선 1 이 노트를 만들지 못했습니다/);
});

test("3 단계를 끼워도 「새 실패」가 같은 단계를 가리킨다 (옛 행은 id 뗀 제목으로)", () => {
  const db = freshDb();
  const base = finish(db, "20260925T000001Z", result([["F1 동선", [["F1.1 가"], ["F1.2 나"], ["F1.3 다"]]]]));
  const cur = finish(db, "20260925T000002Z", result([["F1 동선", [["F1.1 가"], ["F1.9 끼운 것"], ["F1.2 나"], ["F1.3 다", "failed"]], "failed"]]));
  assert.deepEqual(newFailures(cur, base), ["F1.3 다"]);
  const old = base.map((r) => ({ ...r, step_id: null, test: r.test.replace(/^F1 /, ""), title: r.title.replace(/^F1(\.\d+)? /, "") }));
  assert.deepEqual(newFailures(cur, old), ["F1.3 다"]);
});

test("4 F2 에서 reviewed 로 두 단계가 빠져도 비교가 어긋나지 않는다", () => {
  const db = freshDb();
  const all = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`F2.${n} 단계${n}`]);
  const base = finish(db, "20260925T000001Z", result([["F2 동선", all]]));
  const cur = finish(db, "20260925T000002Z", result([["F2 동선", [all[0], all[1], all[2], ["F2.6 단계6", "failed"], all[6], all[7]], "failed"]]));
  assert.deepEqual(newFailures(cur, base), ["F2.6 단계6"]);
  const { steps, baseline } = L.alignSteps(cur, base);
  const b7 = baseline.find((b) => b.key === steps.find((s) => s.step_id === "F2.7").key);
  assert.equal(b7.step_id, "F2.7");
});

test("5 실제 스펙에 id 가 없거나 겹치면 parseSpec 이 던진다", () => {
  const dir = join(ROOT, "qa", "tests");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".spec.ts"))) {
    const src = readFileSync(join(dir, f), "utf8");
    const p = L.parseSpec(src, `tests/${f}`);
    assert.ok(p.tests.length > 0, f);
    for (const t of p.tests) { assert.match(t.id, /^[A-Z]\d+$/); for (const s of t.steps) assert.ok(s.id.startsWith(`${t.id}.`), `${f} ${s.title}`); }
  }
  const flow = readFileSync(join(dir, "flow.spec.ts"), "utf8");
  assert.throws(() => L.parseSpec(flow.replace('"F1.2 ', '"F1.1 '), "dup"), /F1\.1/);
  assert.throws(() => L.parseSpec(flow.replace('"F1.2 ', '"'), "noid"), /id/);
});

test("6 가짜 업체 실행의 통과는 진짜 실행의 기준이 아니다", () => {
  const db = freshDb();
  const dep = (id, fakes) => db.prepare("INSERT INTO deployments (id, slot, action, status, config, started_at) VALUES (?,1,'up','ok',?,?)")
    .run(id, JSON.stringify({ fakes }), "2026-09-25T00:00:00Z");
  dep("dep_REAL", []); dep("dep_FAKE", ["soniox", "llm"]);
  const run = (id, d, status) => db.prepare("INSERT INTO qa_runs (id, slot, deployment_id, combo, specs, status, started_at) VALUES (?,1,?,'smoke','[]',?,?)")
    .run(id, d, status, `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T${id.slice(9, 11)}:${id.slice(11, 13)}:${id.slice(13, 15)}Z`);
  run("20260925T010000Z", "dep_REAL", "pass");
  run("20260925T020000Z", "dep_FAKE", "pass");
  run("20260925T030000Z", "dep_REAL", "fail");
  const r = db.prepare("SELECT * FROM qa_runs WHERE id = '20260925T030000Z'").get();
  assert.equal(L.baselineRun(db, r)?.id, "20260925T010000Z");
});

test("7 통과한 단계에도 t0/t1 이 있고, 옛 실행(단계 기록 없음)은 추정 창이 나온다", () => {
  const db = freshDb();
  const ev = [
    { at: "2026-09-25T00:00:01.000Z", test: "F1", step: "F1.1", kind: "step", phase: "start", loc: "tests/flow.spec.ts:13" },
    { at: "2026-09-25T00:00:02.500Z", test: "F1", step: "F1.1", kind: "step", phase: "end" },
  ];
  const rows = finish(db, "20260925T000001Z", result([["F1 동선", [["F1.1 가"]]]]), ev);
  const s = rows.find((r) => r.step_id === "F1.1");
  assert.equal(s.t0, "2026-09-25T00:00:01.000Z");
  assert.equal(s.t1, "2026-09-25T00:00:02.500Z");
  assert.equal(s.loc, "tests/flow.spec.ts:13");
  const old = finish(db, "20260925T025221Z", withIds());
  const o = old.find((r) => r.step_id === "F1.1");
  assert.equal(o.t0, "2026-09-25T02:53:36.309Z");
  assert.equal(o.t1, new Date(Date.parse(o.t0) + 16483).toISOString());
  assert.equal(o.loc, null, "추정 창은 loc 가 비어 있음으로 구분");
});
