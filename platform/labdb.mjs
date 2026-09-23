#!/usr/bin/env node
/**
 * 관제 DB — 슬롯 · 배포 · 데이터 세대 · QA 실행을 한 파일(SQLite)에 남깁니다.
 *
 * **쓰는 길은 이 CLI 하나입니다.** `lab` 과 `qa/run.sh` 가 부르고, 관제(`server.mjs`)는 `openDb()` 로 읽기만 합니다.
 * 식별자:
 *   슬롯      env-00N — 이름일 뿐입니다. 같은 이름 아래 SHA·설정·DB 가 바뀝니다.
 *   배포      dep_<ULID>  — `lab up`·`restart` 한 번. 요청 SHA 와 **도는 것에서 읽은** SHA 를 같이 남깁니다.
 *   데이터    data_<ULID> — postgres 볼륨이 새로 생기거나 `lab reset` 으로 비울 때 바뀝니다.
 *   실행      qa/runs/<RUN ID> — 시작할 때 running 으로 들어가고 끝나면 pass·fail·cut.
 *
 * usage: node platform/labdb.mjs <명령> …   (명령 목록: help)
 */
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
export const DB_PATH = process.env.LAB_DB ?? join(HERE, "data", "lab.db");

// 버전마다 한 덩어리. 고칠 때는 뒤에 더합니다 — 앞의 것을 고치면 이미 만든 DB 와 갈라집니다.
const MIGRATIONS = [`
  CREATE TABLE slots (
    slot INTEGER PRIMARY KEY,
    deployment_id TEXT,
    data_gen_id TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE data_generations (
    id TEXT PRIMARY KEY,
    slot INTEGER NOT NULL,
    volume TEXT NOT NULL,
    volume_created_at TEXT,
    reason TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT
  );
  CREATE TABLE deployments (
    id TEXT PRIMARY KEY,
    slot INTEGER NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL,
    actor TEXT,
    req_server TEXT, req_ai TEXT, req_web TEXT,
    act_server TEXT, act_ai TEXT, act_web TEXT,
    images TEXT,
    config TEXT,
    config_hash TEXT,
    data_gen_id TEXT,
    lab_sha TEXT,
    exit_code INTEGER,
    note TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    ended_at TEXT
  );
  CREATE INDEX deployments_slot ON deployments(slot, started_at);
  CREATE TABLE qa_runs (
    id TEXT PRIMARY KEY,
    slot INTEGER NOT NULL,
    deployment_id TEXT,
    data_gen_id TEXT,
    combo TEXT,
    specs TEXT NOT NULL,
    actor TEXT,
    source TEXT,
    pid INTEGER,
    status TEXT NOT NULL,
    exit_code INTEGER,
    passed INTEGER, failed INTEGER, flaky INTEGER, skipped INTEGER,
    ms INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  );
  CREATE INDEX qa_runs_started ON qa_runs(started_at);
  CREATE TABLE qa_checks (
    run_id TEXT NOT NULL,
    name TEXT NOT NULL,
    verdict TEXT NOT NULL,
    summary TEXT,
    PRIMARY KEY (run_id, name)
  );
  CREATE TABLE qa_steps (
    run_id TEXT NOT NULL,
    test TEXT NOT NULL,
    idx INTEGER NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    ms INTEGER,
    error TEXT,
    PRIMARY KEY (run_id, test, idx)
  );
`];

export function openDb(path = DB_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // lab·run.sh·관제가 같은 파일을 동시에 엽니다. WAL 이면 읽기가 쓰기를 안 막습니다.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const v = db.prepare("SELECT max(version) AS v FROM schema_version").get().v ?? 0;
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(MIGRATIONS[i]);
      db.prepare("INSERT INTO schema_version VALUES (?)").run(i + 1);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  return db;
}

// ── 조각 ─────────────────────────────────────────────────────────────────────
const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function ulid(t = Date.now()) {
  let time = "";
  for (let i = 0; i < 10; i++) { time = CROCK[t % 32] + time; t = Math.floor(t / 32); }
  const r = randomBytes(16);
  return time + [...r].map((b) => CROCK[b % 32]).join("");
}
const now = () => new Date().toISOString();
const envName = (slot) => `env-${String(slot).padStart(3, "0")}`;
const proj = (slot) => `heymoa-${envName(slot)}`;
const SHA = /^[0-9a-f]{40}$/;
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const run = (cmd, args, opts = {}) => {
  try { return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], ...opts }).trim(); }
  catch { return null; }
};
const actorNow = () => process.env.LAB_ACTOR || process.env.USER || "cli";

/** `KEY=VAL` 줄들. 비밀로 보이는 이름은 값 대신 sha256 앞 12자 — 바뀐 것은 보이고 값은 안 남습니다. */
const SECRETISH = /KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE/;
function envFile(path, { maskAll = false } = {}) {
  if (!existsSync(path)) return null;
  const out = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (!m) continue;
    out[m[1]] = (maskAll || SECRETISH.test(m[1])) && m[2] ? `sha256:${sha256(m[2]).slice(0, 12)}` : m[2];
  }
  return out;
}

// ── 도는 것을 읽는다 ────────────────────────────────────────────────────────
function inspect(name) {
  const raw = run("docker", ["inspect", name]);
  try { return raw ? JSON.parse(raw)[0] : null; } catch { return null; }
}

/** web 소스의 HEAD 와, 그 HEAD 가 **컨테이너가 뜬 뒤에** 바뀌었는지.
 *  워크트리를 제자리에서 옮기면 compose 는 바뀐 게 없다며 web 을 그대로 둡니다 —
 *  옛 빌드가 새 SHA 이름으로 돕니다(2026-09-23 env-001: 10:17 기동, 12:13 checkout). */
function webSource(c) {
  const src = c?.Mounts?.find((m) => m.Destination === "/app")?.Source;
  if (!src) return null;
  const head = run("git", ["-C", src, "rev-parse", "HEAD"]);
  const headFile = run("git", ["-C", src, "rev-parse", "--path-format=absolute", "--git-path", "HEAD"]);
  const movedAt = headFile && existsSync(headFile) ? statSync(headFile).mtimeMs : null;
  const startedAt = Date.parse(c.State?.StartedAt ?? "");
  const dirty = run("git", ["-C", src, "status", "--porcelain", "--untracked-files=no"]);
  return {
    src, head, dirty: !!dirty,
    // 1초는 도커 시각(나노초)과 파일 시각의 어긋남을 봐줍니다.
    stale: !!(movedAt && Number.isFinite(startedAt) && movedAt > startedAt + 1000),
  };
}

/** 슬롯에서 **지금 도는** server·ai·web 의 정체. `.env` 가 아니라 컨테이너에 묻습니다. */
export function probe(slot) {
  const images = {}, act = {};
  for (const svc of ["server", "ai", "web"]) {
    const c = inspect(`${proj(slot)}-${svc}-1`);
    if (!c) { images[svc] = null; act[svc] = null; continue; }
    const state = c.State?.Status ?? null;
    if (svc === "web") {
      const w = webSource(c);
      images.web = { state, startedAt: c.State?.StartedAt ?? null, ...w };
      act.web = w?.head && !w.stale ? w.head : null;
      continue;
    }
    const tag = c.Config?.Image ?? "";
    const digest = run("docker", ["image", "inspect", c.Image, "--format", "{{json .RepoDigests}}"]);
    const t = /:([0-9a-f]{40})$/.exec(tag)?.[1];
    images[svc] = { state, startedAt: c.State?.StartedAt ?? null, tag, image: c.Image,
      digests: digest ? JSON.parse(digest) : [] };
    act[svc] = t ?? `local:${String(c.Image).replace(/^sha256:/, "").slice(0, 12)}`;
  }
  return { images, act };
}

/** 슬롯 설정 스냅샷. 비밀은 해시로만. */
function configOf(slot) {
  const dir = join(ROOT, "envs", envName(slot));
  const env = envFile(join(dir, ".env")) ?? {};
  const svcEnv = {};
  for (const s of ["server", "ai", "web"]) { const e = envFile(join(dir, `${s}.env`)); if (e) svcEnv[s] = e; }
  const compose = existsSync(join(ROOT, "compose.yml")) ? sha256(readFileSync(join(ROOT, "compose.yml"))).slice(0, 12) : null;
  const config = {
    env, svcEnv, compose,
    profiles: env.LAB_PROFILES ?? "",
    fakes: (env.LAB_FAKE ?? "").split(",").filter(Boolean),
    secrets: envFile(join(ROOT, "secrets.env"), { maskAll: true }),
  };
  return { config, hash: sha256(JSON.stringify(config)).slice(0, 12) };
}

/** `.env` 에 고정된 SHA. 이번 명령이 안 준 서비스의 「요청」은 이것입니다. */
function pinned(slot) {
  const env = envFile(join(ROOT, "envs", envName(slot), ".env")) ?? {};
  const tag = (v) => /:([0-9a-f]{40})$/.exec(v ?? "")?.[1] ?? null;
  return { server: tag(env.SERVER_IMAGE), ai: tag(env.AI_IMAGE), web: SHA.test(env.LAB_REF_WEB ?? "") ? env.LAB_REF_WEB : null };
}

// ── 쓰기 ────────────────────────────────────────────────────────────────────
function slotRow(db, slot) {
  db.prepare("INSERT OR IGNORE INTO slots (slot, updated_at) VALUES (?, ?)").run(slot, now());
  return db.prepare("SELECT * FROM slots WHERE slot = ?").get(slot);
}

/** 볼륨이 그대로면 같은 세대, 새로 생겼으면 새 세대. 볼륨이 없으면 null. */
function ensureDataGen(db, slot, reason = "volume") {
  const volume = `${proj(slot)}_postgres_data`;
  const created = run("docker", ["volume", "inspect", volume, "--format", "{{.CreatedAt}}"]);
  const cur = slotRow(db, slot).data_gen_id;
  const row = cur ? db.prepare("SELECT * FROM data_generations WHERE id = ?").get(cur) : null;
  if (!created) return null;
  if (reason === "volume" && row && row.volume_created_at === created) return row.id;
  const id = `data_${ulid()}`;
  if (row) db.prepare("UPDATE data_generations SET ended_at = ? WHERE id = ? AND ended_at IS NULL").run(now(), row.id);
  db.prepare("INSERT INTO data_generations (id, slot, volume, volume_created_at, reason, started_at) VALUES (?,?,?,?,?,?)")
    .run(id, slot, volume, created, reason, now());
  db.prepare("UPDATE slots SET data_gen_id = ?, updated_at = ? WHERE slot = ?").run(id, now(), slot);
  return id;
}

/** 이 배포를 슬롯의 지금 배포로. 앞의 것은 끝난 시각을 받습니다. */
function makeCurrent(db, slot, id) {
  const prev = slotRow(db, slot).deployment_id;
  if (prev && prev !== id) db.prepare("UPDATE deployments SET ended_at = ? WHERE id = ? AND ended_at IS NULL").run(now(), prev);
  db.prepare("UPDATE slots SET deployment_id = ?, updated_at = ? WHERE slot = ?").run(id, now(), slot);
}

/** `why` 는 실패가 아니라 설명입니다(관측한 이유 등). 실패는 exit 와 요청≠실제만. */
function finishDeployment(db, id, exitCode, why) {
  const d = db.prepare("SELECT * FROM deployments WHERE id = ?").get(id);
  if (!d) throw new Error(`그런 배포가 없습니다: ${id}`);
  const { images, act } = probe(d.slot);
  const pin = pinned(d.slot);
  const req = { server: d.req_server ?? pin.server, ai: d.req_ai ?? pin.ai, web: d.req_web ?? pin.web };
  const miss = ["server", "ai", "web"].filter((s) => SHA.test(req[s] ?? "") && act[s] !== req[s]).map((s) => {
    const why = s === "web" && images.web?.stale ? ` (소스 HEAD ${images.web.head?.slice(0, 8)} 가 컨테이너 기동 뒤에 바뀜 — 옛 빌드가 돕니다)` : "";
    return `${s} 요청 ${req[s].slice(0, 8)} ≠ 실제 ${act[s]?.slice(0, 12) ?? "없음"}${why}`;
  });
  const errors = [exitCode !== 0 ? `lab 이 exit ${exitCode} 로 끝났습니다` : null, ...miss].filter(Boolean);
  if (images.web?.stale && !miss.some((m) => m.startsWith("web")))
    why = [why, `web 소스 HEAD ${images.web.head?.slice(0, 8)} 가 컨테이너 기동 뒤에 바뀌었습니다 — 옛 빌드가 돕니다`].filter(Boolean).join("; ");
  const { config, hash } = configOf(d.slot);
  const gen = ensureDataGen(db, d.slot);
  db.prepare(`UPDATE deployments SET status = ?, req_server = ?, req_ai = ?, req_web = ?,
      act_server = ?, act_ai = ?, act_web = ?, images = ?, config = ?, config_hash = ?, data_gen_id = ?,
      exit_code = ?, note = ?, finished_at = ? WHERE id = ?`)
    .run(errors.length ? "failed" : "ok", req.server, req.ai, req.web, act.server, act.ai, act.web,
      JSON.stringify(images), JSON.stringify(config), hash, gen, exitCode, [...errors, why].filter(Boolean).join("; ") || null, now(), id);
  makeCurrent(db, d.slot, id);
  return { ...d, status: errors.length ? "failed" : "ok", act, req, errors, gen, mismatch: miss.length > 0 };
}

function startDeployment(db, slot, action, req = {}) {
  const id = `dep_${ulid()}`;
  slotRow(db, slot);
  const labSha = run("git", ["-C", ROOT, "rev-parse", "HEAD"]);
  db.prepare(`INSERT INTO deployments (id, slot, action, status, actor, req_server, req_ai, req_web, lab_sha, started_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id, slot, action, "starting", actorNow(), req.server ?? null, req.ai ?? null, req.web ?? null, labSha, now());
  return id;
}

/** lab 을 안 지나고 바뀐 것(또는 DB 전에 띄운 것)을 **관측한 배포**로 남깁니다. 요청은 비워 둡니다. */
function observe(db, slot, why) {
  const id = startDeployment(db, slot, "observe", { server: "", ai: "", web: "" });
  return finishDeployment(db, id, 0, why);
}

const short = (s) => (s ? (SHA.test(s) ? s.slice(0, 8) : s) : "—");
const line = (d) => `배포 ${d.id} ${d.status} · server ${short(d.act?.server ?? d.act_server)} · ai ${short(d.act?.ai ?? d.act_ai)} · web ${short(d.act?.web ?? d.act_web)}`;

// ── QA ──────────────────────────────────────────────────────────────────────
function walkSteps(suite, out = []) {
  for (const s of suite.suites ?? []) walkSteps(s, out);
  for (const spec of suite.specs ?? [])
    for (const t of spec.tests ?? [])
      for (const r of (t.results ?? []).slice(-1))
        out.push({ test: spec.title, status: r.status, ms: r.duration, steps: (r.steps ?? []).filter((st) => (st.category ?? "test.step") === "test.step") });
  return out;
}

function qaFinish(db, id, exitCode, dir) {
  const read = (f) => { try { return JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { return null; } };
  const result = read("result.json");
  const st = result?.stats;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM qa_steps WHERE run_id = ?").run(id);
    db.prepare("DELETE FROM qa_checks WHERE run_id = ?").run(id);
    const ins = db.prepare("INSERT OR REPLACE INTO qa_steps (run_id, test, idx, title, status, ms, error) VALUES (?,?,?,?,?,?,?)");
    for (const t of result ? (result.suites ?? []).flatMap((s) => walkSteps(s)) : []) {
      t.steps.forEach((s, i) => ins.run(id, t.test, i, s.title, s.error ? "failed" : "passed", s.duration ?? null,
        s.error?.message?.replace(/\x1b\[[0-9;]*m/g, "").split("\n")[0].slice(0, 300) ?? null));
      // 테스트 자체의 결과는 idx -1 로 — 단계가 다 통과해도 soft 실패로 테스트가 실패할 수 있습니다.
      ins.run(id, t.test, -1, t.test, t.status, t.ms ?? null, null);
    }
    const tj = read("transcript.json");
    const txt = existsSync(join(dir, "transcript.txt")) ? readFileSync(join(dir, "transcript.txt"), "utf8") : "";
    const chk = db.prepare("INSERT OR REPLACE INTO qa_checks (run_id, name, verdict, summary) VALUES (?,?,?,?)");
    if (Array.isArray(tj)) for (const t of tj)
      chk.run(id, tj.length > 1 ? `transcript:${t.note}` : "transcript", t.verdict, JSON.stringify({
        note: t.note, heard: t.heard, total: t.total, mean: t.mean, labeled: t.labeled,
        misassigned: t.misassigned, voice_label: t.voice_label, reasons: t.reasons }));
    else if (txt.startsWith("SKIP")) chk.run(id, "transcript", "skip", JSON.stringify({ reason: txt.split("\n")[0].slice(5) }));
    // 동선이 브라우저에서 내린 판정(events.jsonl 의 verdict 가 있는 줄). 지금은 채팅 담당자 하나입니다.
    const ev = existsSync(join(dir, "events.jsonl")) ? readFileSync(join(dir, "events.jsonl"), "utf8").split("\n") : [];
    for (const raw of ev) {
      let e; try { e = JSON.parse(raw); } catch { continue; }
      if (e.kind === "chat-assignee") chk.run(id, e.kind, e.verdict, JSON.stringify({ q: e.q, a: e.a, names: e.names, bad: e.bad }));
    }
    const status = exitCode === null || exitCode >= 128 ? "cut" : exitCode === 0 ? "pass" : "fail";
    db.prepare(`UPDATE qa_runs SET status = ?, exit_code = ?, passed = ?, failed = ?, flaky = ?, skipped = ?, ms = ?, ended_at = ?
        WHERE id = ?`)
      .run(status, exitCode, st?.expected ?? null, st?.unexpected ?? null, st?.flaky ?? null, st?.skipped ?? null,
        st?.duration != null ? Math.round(st.duration) : null, now(), id);
    db.exec("COMMIT");
    return status;
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

// ── CLI ─────────────────────────────────────────────────────────────────────
const HELP = `labdb — 관제 DB (${DB_PATH})

쓰기 (lab · qa/run.sh 가 부릅니다)
  deploy-start <slot> <up|restart> [server=SHA|local] [ai=…] [web=…]   → dep_ID 를 찍습니다
  deploy-finish <dep_ID> <exit>     도는 것을 읽어 기록. 요청≠실제면 failed 로 남기고 exit 3
  slot-down <slot>                  지금 배포·데이터 세대를 끝냅니다
  data-reset <slot>                 데이터 세대를 새로 (lab reset)
  web-stale <slot>                  web 소스가 컨테이너보다 새것이면 exit 0, 아니면 1
  qa-start <RUN> <slot> <dir> [--combo C] [--pid P] [spec…]
                                    running 으로 등록, <dir>/deploy.json. 지금 배포가 failed 면 exit 4
                                    (그래도 돌리려면 QA_ALLOW_FAILED_DEPLOY=1)
  qa-finish <RUN> <exit> <dir>      result.json·transcript.json 을 읽어 결과를 채웁니다

읽기
  deploys [slot] [n]                배포 이력 (최신순)
  runs [n]                          QA 실행 (최신순)
  show <dep_…|data_…|RUN ID>        한 줄 전부 (JSON)

실행자: LAB_ACTOR (관제가 이메일을 넣습니다) → 없으면 $USER`;

function main(argv) {
  const [cmd, ...a] = argv;
  if (!cmd || cmd === "help" || cmd === "--help") { console.log(HELP); return 0; }
  const db = openDb();
  const slotArg = (v) => { const n = Number(v); if (!(n >= 1 && n <= 9)) throw new Error(`환경 번호는 1..9 입니다: ${v}`); return n; };

  switch (cmd) {
    case "deploy-start": {
      const slot = slotArg(a[0]), action = a[1];
      if (!["up", "restart"].includes(action)) throw new Error("action 은 up · restart 입니다");
      const req = {};
      for (const kv of a.slice(2)) {
        const m = /^(server|ai|web)=(.+)$/.exec(kv);
        if (!m) throw new Error(`svc=SHA 모양이 아닙니다: ${kv}`);
        req[m[1]] = m[2];
      }
      console.log(startDeployment(db, slot, action, req));
      return 0;
    }
    case "deploy-finish": {
      const d = finishDeployment(db, a[0], Number(a[1] ?? 0));
      console.log(line(d) + (d.gen ? ` · 데이터 ${d.gen}` : ""));
      for (const e of d.errors) console.log(`  ✗ ${e}`);
      return d.mismatch ? 3 : 0;
    }
    case "slot-down": {
      const slot = slotArg(a[0]), s = slotRow(db, slot), t = now();
      if (s.deployment_id) db.prepare("UPDATE deployments SET ended_at = ? WHERE id = ? AND ended_at IS NULL").run(t, s.deployment_id);
      if (s.data_gen_id) db.prepare("UPDATE data_generations SET ended_at = ? WHERE id = ? AND ended_at IS NULL").run(t, s.data_gen_id);
      db.prepare("UPDATE slots SET deployment_id = NULL, data_gen_id = NULL, updated_at = ? WHERE slot = ?").run(t, slot);
      return 0;
    }
    case "data-reset": {
      const id = ensureDataGen(db, slotArg(a[0]), "reset");
      console.log(`데이터 ${id ?? "없음 (볼륨이 없습니다)"}`);
      return 0;
    }
    case "web-stale": {
      const w = webSource(inspect(`${proj(slotArg(a[0]))}-web-1`));
      return w?.stale ? 0 : 1;
    }
    case "qa-start": {
      const [id, slotRaw, dir] = a;
      if (!/^\d{8}T\d{6}Z$/.test(id ?? "")) throw new Error(`RUN ID 모양이 아닙니다: ${id}`);
      const slot = slotArg(slotRaw);
      let combo = null, pid = null;
      const specs = [];
      for (let i = 3; i < a.length; i++) {
        if (a[i] === "--combo") combo = a[++i] || null;
        else if (a[i] === "--pid") pid = Number(a[++i]) || null;
        else specs.push(a[i]);
      }
      const s = slotRow(db, slot);
      let dep = s.deployment_id ? db.prepare("SELECT * FROM deployments WHERE id = ?").get(s.deployment_id) : null;
      if (!dep) {
        observe(db, slot, "관제 DB 가 모르던 환경 — QA 시작 때 도는 것을 읽었습니다");
      } else {
        const { act } = probe(slot);
        const moved = ["server", "ai", "web"].filter((k) => (act[k] ?? null) !== (dep[`act_${k}`] ?? null));
        if (moved.length) observe(db, slot, `lab 을 안 지나고 바뀌었습니다: ${moved.map((k) =>
          `${k} ${short(dep[`act_${k}`])}→${short(act[k])}`).join(", ")}`);
      }
      dep = db.prepare("SELECT d.* FROM slots s JOIN deployments d ON d.id = s.deployment_id WHERE s.slot = ?").get(slot);
      if (dep.status === "failed" && process.env.QA_ALLOW_FAILED_DEPLOY !== "1") {
        console.error(`✗ ${envName(slot)} 의 지금 배포가 실패 상태입니다 — ${dep.id}\n  ${dep.note}\n` +
          `  다시 띄우세요(./lab up …). 그래도 돌리려면 QA_ALLOW_FAILED_DEPLOY=1`);
        return 4;
      }
      const gen = ensureDataGen(db, slot);
      db.prepare(`INSERT INTO qa_runs (id, slot, deployment_id, data_gen_id, combo, specs, actor, source, pid, status, started_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, slot, dep.id, gen, combo, JSON.stringify(specs), actorNow(), process.env.QA_SOURCE || "cli", pid, "running", now());
      mkdirSync(dir, { recursive: true });
      const parse = (v) => { try { return JSON.parse(v); } catch { return v; } };
      writeFileSync(join(dir, "deploy.json"), JSON.stringify({
        run: id, slot: envName(slot),
        deployment: { ...dep, images: parse(dep.images), config: parse(dep.config) },
        data_generation: gen ? db.prepare("SELECT * FROM data_generations WHERE id = ?").get(gen) : null,
      }, null, 2));
      console.log(`${line(dep)} · 데이터 ${gen ?? "—"}`);
      return 0;
    }
    case "qa-finish": {
      const code = a[1] === "" || a[1] === undefined ? null : Number(a[1]);
      console.log(qaFinish(db, a[0], code, resolve(a[2])));
      return 0;
    }
    case "deploys": {
      const rows = a[0]
        ? db.prepare("SELECT * FROM deployments WHERE slot = ? ORDER BY started_at DESC LIMIT ?").all(slotArg(a[0]), Number(a[1] ?? 20))
        : db.prepare("SELECT * FROM deployments ORDER BY started_at DESC LIMIT ?").all(Number(a[1] ?? 20));
      for (const d of rows)
        console.log(`${d.started_at.slice(0, 19)} ${envName(d.slot)} ${d.id} ${d.action.padEnd(7)} ${d.status.padEnd(8)} ` +
          `server ${short(d.act_server)} · ai ${short(d.act_ai)} · web ${short(d.act_web)} · ${d.actor ?? "—"}` +
          `${d.ended_at ? "" : " ← 지금"}${d.note ? `\n    ${d.status === "failed" ? "✗" : "·"} ${d.note}` : ""}`);
      return 0;
    }
    case "runs": {
      for (const r of db.prepare("SELECT * FROM qa_runs ORDER BY started_at DESC LIMIT ?").all(Number(a[0] ?? 20)))
        console.log(`${r.id} ${envName(r.slot)} ${(r.combo ?? JSON.parse(r.specs).join("+")).padEnd(13)} ${r.status.padEnd(7)} ${r.deployment_id ?? "—"} ${r.actor ?? "—"}`);
      return 0;
    }
    case "show": {
      const id = a[0] ?? "";
      const row = id.startsWith("dep_") ? db.prepare("SELECT * FROM deployments WHERE id = ?").get(id)
        : id.startsWith("data_") ? db.prepare("SELECT * FROM data_generations WHERE id = ?").get(id)
        : db.prepare("SELECT * FROM qa_runs WHERE id = ?").get(id);
      if (!row) { console.error(`없습니다: ${id}`); return 1; }
      if (!id.startsWith("dep_") && !id.startsWith("data_")) {
        row.checks = db.prepare("SELECT name, verdict, summary FROM qa_checks WHERE run_id = ?").all(id);
        row.steps = db.prepare("SELECT test, idx, title, status, ms FROM qa_steps WHERE run_id = ? ORDER BY test, idx").all(id);
      }
      console.log(JSON.stringify(row, null, 2));
      return 0;
    }
    default:
      console.error(`모르는 명령: ${cmd}\n\n${HELP}`);
      return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error(`✗ labdb: ${e.message}`); process.exitCode = 1; }
}
