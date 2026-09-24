// 기간 분리: up → QA → down → up → QA 이면 카드에는 두 번째 기간 것만.  node --test platform/period.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmp = mkdtempSync(join(tmpdir(), "labdb-period-"));
process.env.LAB_DB = join(tmp, "lab.db");
const { openDb, comboRuns } = await import("./labdb.mjs");
// 슬롯 9 — 박스에서 쓰지 않는 자리라 docker 에 물어도 아무것도 없습니다.
const cli = (...a) => execFileSync("node", ["--no-warnings", join(import.meta.dirname, "labdb.mjs"), ...a],
  { env: { ...process.env, LAB_ACTOR: "test" }, encoding: "utf8" }).trim();
const up = () => { const id = cli("deploy-start", "9", "up"); cli("deploy-finish", id, "0"); return id; };
const qa = (run) => { cli("qa-start", run, "9", join(tmp, run), "--combo", "smoke"); cli("qa-finish", run, "0", join(tmp, run)); };

test("다시 띄우면 카드는 새 기간 실행만", () => {
  const d1 = up(); qa("20990101T000001Z");
  cli("deploy-finish", cli("deploy-start", "9", "restart"), "0"); qa("20990101T000002Z");
  cli("slot-down", "9");
  const d2 = up(); qa("20990101T000003Z");
  const db = openDb();
  assert.deepEqual(comboRuns(db, "smoke", { slot: 9 }).map((r) => r.id), ["20990101T000003Z"]);
  assert.equal(comboRuns(db, "smoke").length, 3, "slot 없이는 전체(추정용)");
  const period = (id) => db.prepare("SELECT period FROM deployments WHERE id = ?").get(id).period;
  assert.equal(period(d1), d1);
  assert.equal(period(d2), d2);
  cli("slot-down", "9");
  assert.deepEqual(comboRuns(db, "smoke", { slot: 9 }), [], "내려가 있으면 지금 기간이 없습니다");
});
