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
 *   기간      슬롯을 up 한 때부터 down 할 때까지. 그 기간 첫 배포의 dep_ID(deployments.period). 실행은 배포로 기간에 묶입니다.
 *
 * usage: node platform/labdb.mjs <명령> …   (명령 목록: help)
 */
import { DatabaseSync } from "node:sqlite";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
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
`, `
  -- 대기열: status = queued → starting(관제가 seed·run 을 띄움) → running(run.sh 가 RUN ID 로 바꿔 씀).
  -- queued 인 동안 id 는 q_<ULID>. 취소는 cancelled. 보관: 큰 파일을 지운 시각이 pruned_at.
  ALTER TABLE qa_runs ADD COLUMN queued_at TEXT;
  ALTER TABLE qa_runs ADD COLUMN note TEXT;
  ALTER TABLE qa_runs ADD COLUMN pruned_at TEXT;
  CREATE INDEX qa_runs_status ON qa_runs(status, queued_at);
`, `
  -- 2026-09-24 에 넣었다가 쓰지 않기로 한 열. 이미 만든 DB 와 번호를 맞추려고 둡니다.
  ALTER TABLE slots ADD COLUMN up_since TEXT;
`, `
  -- 기간: 슬롯을 up 한 때부터 down 할 때까지 = 그 기간 첫 배포의 id. restart·observe·다시 up 은 앞 배포의 기간을 잇습니다.
  -- 옛 행은 시각으로 가릅니다 — 앞 배포가 이 배포 시작 전에 끝났으면(slot-down) 새 기간.
  -- restart 는 새 배포가 끝날 때 앞 것을 닫으므로(makeCurrent) 앞 것의 끝이 새것의 시작보다 늦습니다.
  ALTER TABLE deployments ADD COLUMN period TEXT;
  WITH o AS (SELECT id, slot, started_at, lag(id) OVER w AS prev, lag(ended_at) OVER w AS prev_end
             FROM deployments WINDOW w AS (PARTITION BY slot ORDER BY started_at)),
       s AS (SELECT id, slot, started_at FROM o WHERE prev IS NULL OR prev_end <= started_at)
  UPDATE deployments SET period = (SELECT s.id FROM s WHERE s.slot = deployments.slot AND s.started_at <= deployments.started_at
    ORDER BY s.started_at DESC LIMIT 1);
  CREATE INDEX deployments_period ON deployments(period);
`, `
  -- 테스트·단계 id(F1.8)와 실패 해석. 1–5단계(명세 2026-09-25)가 쓰는 열을 한 덩어리로. 인덱스는 두지 않습니다(행이 적음).
  -- step_id: 제목 머리의 id(idx -1 행은 테스트 id). 옛 행은 NULL 이고 제목으로 맞춥니다(alignSteps).
  -- loc·t0·t1: kit 의 step() 이 남긴 호출 위치와 시각 창. loc 가 NULL 이면 t0·t1 은 result.json 에서 어림한 것입니다.
  ALTER TABLE qa_steps ADD COLUMN step_id TEXT;
  ALTER TABLE qa_steps ADD COLUMN rule TEXT;
  ALTER TABLE qa_steps ADD COLUMN loc TEXT;
  ALTER TABLE qa_steps ADD COLUMN t0 TEXT;
  ALTER TABLE qa_steps ADD COLUMN t1 TEXT;
  ALTER TABLE qa_runs ADD COLUMN cause TEXT;
  ALTER TABLE qa_runs ADD COLUMN lab_sha TEXT;
  ALTER TABLE qa_runs ADD COLUMN digest TEXT;
`, `
  -- DB 판정(db-*) 요약을 글자 그대로 넣던 4단계 첫 판의 행 → 명세(openapi QaCheck.summary)의 객체 {line}.
  UPDATE qa_checks SET summary = json_object('line', json_extract(summary, '$'))
    WHERE name LIKE 'db-%' AND json_valid(summary) AND json_type(summary) = 'text';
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
const SEOUL = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
/** 사람이 볼 시각 `MM-DD HH:mm`(Asia/Seoul). 저장·비교는 `now()` 의 UTC ISO 그대로 합니다. */
export function kst(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "—";
  const p = Object.fromEntries(SEOUL.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
const envName = (slot) => `env-${String(slot).padStart(3, "0")}`;
const proj = (slot) => `heymoa-${envName(slot)}`;
const SHA = /^[0-9a-f]{40}$/;
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const run = (cmd, args, opts = {}) => {
  try { return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], ...opts }).trim(); }
  catch { return null; }
};
const actorNow = () => process.env.LAB_ACTOR || process.env.USER || "cli";
/** lab 저장소의 판. 커밋 안 한 고침(추적 파일)이 있으면 `+dirty` — 그 판으로는 다시 못 돌립니다. */
const labSha = () => {
  const head = run("git", ["-C", ROOT, "rev-parse", "HEAD"]);
  return head && run("git", ["-C", ROOT, "status", "--porcelain", "--untracked-files=no"]) ? `${head}+dirty` : head;
};

/** `KEY=VAL` 줄들. 비밀로 보이는 이름은 값 대신 sha256 앞 12자 — 바뀐 것은 보이고 값은 안 남습니다. */
// 이름의 한 마디로 봅니다 — `PORT_VALKEY` 의 VALKEY 는 KEY 가 아니고, `…_COOKIE_NAME` 은 이름입니다.
const SECRETISH = /(^|_)(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE)(_|$)/;
const secretish = (k) => SECRETISH.test(k) && !/_NAME$/.test(k);
function envFile(path, { maskAll = false } = {}) {
  if (!existsSync(path)) return null;
  const out = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (!m) continue;
    out[m[1]] = (maskAll || secretish(m[1])) && m[2] ? `sha256:${sha256(m[2]).slice(0, 12)}` : m[2];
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

// ── 초대 메일이 ministack 밖으로 못 나간다 (L-158) ─────────────────────────────
// 겹 셋: 롤(heymoa-lab-role 은 ses:SendEmail implicitDeny) · 엔드포인트 고정(compose) · 여기.
// 도는 server 컨테이너의 환경·마운트를 봅니다 — .env 가 아니라 실제로 받은 값.
export const SES_ENDPOINT = "http://ministack:4566";
/** 어긴 것마다 한 줄. `env` 는 컨테이너 환경(KEY→값), `awsMount` 는 /root/.aws 에 물린 호스트 경로. */
export function sesViolations(env, awsMount) {
  // JVM 이 -D 를 읽는 자리는 셋입니다. server.env(자유 키)로 JAVA_TOOL_OPTIONS 도 들어올 수 있습니다.
  const opts = ["JAVA_OPTS", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS"].map((k) => env[k] ?? "").join(" ");
  const on = /^true$/i.test(env.INVITATION_EMAIL_ENABLED ?? "") || /invitation\.email\.enabled=true/i.test(opts);
  const bad = [];
  if (on && env.AWS_ENDPOINT_URL_SESV2 !== SES_ENDPOINT)
    bad.push(`발송이 켜졌는데 AWS_ENDPOINT_URL_SESV2 가 ${env.AWS_ENDPOINT_URL_SESV2 || "없음"} — 진짜 SES 로 나갑니다`);
  // SDK 는 서비스별 시스템 속성을 같은 이름의 환경변수보다 먼저 봅니다.
  for (const [, v] of opts.matchAll(/-Daws\.endpointUrlSes\w*=(\S+)/gi))
    if (on && v !== SES_ENDPOINT) bad.push(`발송이 켜졌는데 JVM 속성 aws.endpointUrlSesV2=${v} 가 AWS_ENDPOINT_URL_SESV2 를 이깁니다 — 진짜 SES 로 나갑니다`);
  if (on && awsMount && !/\/\.no-aws\/?$/.test(awsMount))
    bad.push(`발송이 켜졌는데 /root/.aws 에 ${awsMount}(LAB_AWS_DIR) — 롤 대신 그 자격이 먼저 쓰입니다`);
  if (/^(true|1)$/i.test(env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS ?? "") || /aws\.ignoreConfiguredEndpointUrls/.test(opts))
    bad.push("엔드포인트 변수를 무시하게 설정됨(AWS_IGNORE_CONFIGURED_ENDPOINT_URLS·aws.ignoreConfiguredEndpointUrls)");
  return { enabled: on, bad };
}
export function sesGuard(slot) {
  const c = inspect(`${proj(slot)}-server-1`);
  if (!c) return { enabled: null, bad: [] };
  const env = Object.fromEntries((c.Config?.Env ?? []).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return sesViolations(env, c.Mounts?.find((m) => m.Destination === "/root/.aws")?.Source ?? null);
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
  const ses = sesGuard(d.slot).bad;
  // 기록만 failed 로 두면 그 server 가 공개 주소에서 계속 돌며 아웃박스(PT10S)를 보냅니다 — 세웁니다.
  if (ses.length) ses.push(run("docker", ["stop", `${proj(d.slot)}-server-1`]) != null ? "server 컨테이너를 멈췄습니다" : "server 컨테이너를 못 멈췄습니다 — 손으로 ./lab down");
  const errors = [exitCode !== 0 ? `lab 이 exit ${exitCode} 로 끝났습니다` : null, ...miss, ...ses].filter(Boolean);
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
  return { ...d, status: errors.length ? "failed" : "ok", act, req, errors, gen, mismatch: miss.length > 0 || ses.length > 0 };
}

function startDeployment(db, slot, action, req = {}) {
  const id = `dep_${ulid()}`;
  // 슬롯에 지금 배포가 있으면 그 기간을 잇고, 없으면(내렸거나 처음) 이 배포가 새 기간을 엽니다.
  const cur = slotRow(db, slot).deployment_id;
  const period = cur ? db.prepare("SELECT period FROM deployments WHERE id = ?").get(cur)?.period ?? cur : id;
  db.prepare(`INSERT INTO deployments (id, slot, action, status, actor, req_server, req_ai, req_web, lab_sha, started_at, period)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, slot, action, "starting", actorNow(), req.server ?? null, req.ai ?? null, req.web ?? null, labSha(), now(), period);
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
// 스펙을 **정적으로** 읽습니다 — `test("…")`·`test.step("…")` 제목과 그 몸통의 판정 모양.
// 코드가 바뀌면 다음 요청에 그대로 따라갑니다(캐시 없음, 파일이 작습니다).
function strEnd(src, i) {
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === "\\") { j++; continue; }
    if (src[j] === src[i]) return j;
  }
  return src.length;
}
/** `from` 의 여는 괄호에 맞는 닫는 괄호. 문자열·템플릿·주석은 건너뜁니다.
 *  ponytail: 정규식 리터럴 안의 따옴표·괄호는 모릅니다 — 스펙에 그런 정규식이 생기면 여기서 어긋납니다. */
function closeOf(src, from) {
  const open = src[from], close = { "{": "}", "(": ")" }[open];
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") { i = strEnd(src, i); continue; }
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); if (i < 0) return src.length; continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i) + 1; continue; }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return src.length;
}
const unquote = (s) => {
  const t = s.trim();
  if (!/^["'`]/.test(t)) return null;
  return t.slice(1, strEnd(t, 0)).replace(/\$\{[^}]*\}/g, "…");
};
/** `expect.soft(값, "메시지")` 의 메시지들. 메시지가 없으면 값의 식을 냅니다. */
function softChecks(body) {
  const out = [];
  for (const m of body.matchAll(/expect\.soft\(/g)) {
    const open = m.index + m[0].length - 1, args = body.slice(open + 1, closeOf(body, open));
    let depth = 0, cut = -1;
    for (let i = 0; i < args.length && cut < 0; i++) {
      const c = args[i];
      if (c === '"' || c === "'" || c === "`") i = strEnd(args, i);
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) depth--;
      else if (c === "," && depth === 0) cut = i;
    }
    out.push((cut >= 0 && unquote(args.slice(cut + 1))) || args.slice(0, cut >= 0 ? cut : undefined).trim());
  }
  return out;
}
const TEST_RE = /(?<![.\w])test\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*async\s*\(\s*\{([^}]*)\}[^)]*\)\s*=>\s*\{/g;
export const STEP_RE = /(if\s*\([^)]*\)\s*)?await\s+(?:test\.)?step\(\s*(["'`])((?:\\.|(?!\2)[^\\])*)\2\s*,\s*async\s*\(\s*\)\s*=>\s*\{/g;
/** 테스트·단계 제목의 id 머리(`F1 `·`F1.8 `). qa/tests/kit.ts 의 ID_RE 와 같은 모양입니다. */
export const ID_RE = /^([A-Z]\d+(?:\.\d+)?) /;
export const stepId = (title) => ID_RE.exec(title ?? "")?.[1] ?? null;
const bare = (title) => String(title ?? "").replace(ID_RE, "");
/** 스펙 한 파일의 테스트·단계. id 가 없거나 겹치면 던집니다 — 번호가 기준 비교·이력의 열쇠라서입니다. */
export function parseSpec(src, spec) {
  const tests = [], seen = new Set();
  const HARD = /\bexpect(\.poll)?\s*\(|throw new Error/;
  const hardIn = (body) => HARD.test(body.replace(/expect\.soft\(/g, ""));
  // 단계가 부르는 스펙 안 도우미(newMeeting·status·ask …)에 hard 판정이 있으면 그 단계도 ● 입니다.
  const helpers = new Map();
  for (const m of src.matchAll(/(?:function\s+(\w+)\s*\(|const\s+(\w+)\s*=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]+)?=>\s*)/g)) {
    const at = m.index + m[0].length, brace = m[1] ? src.indexOf("{", at) : src[at] === "{" ? at : -1;
    helpers.set(m[1] ?? m[2], brace >= 0 ? src.slice(brace, closeOf(src, brace)) : src.slice(at, src.indexOf("\n", at)));
  }
  const hardHelpers = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, body] of helpers)
      if (!hardHelpers.has(name) && (hardIn(body) || [...hardHelpers].some((h) => new RegExp(`\\b${h}\\(`).test(body)))) { hardHelpers.add(name); grew = true; }
  }
  const calls = (body) => [...hardHelpers].some((h) => new RegExp(`\\b${h}\\(`).test(body));
  const own = (title, what) => {
    const id = stepId(title);
    if (!id) throw new Error(`${spec}: ${what} 제목에 id 가 없습니다 — 「${title}」`);
    if (seen.has(id)) throw new Error(`${spec}: id ${id} 가 겹칩니다 — 「${title}」`);
    seen.add(id);
    return id;
  };
  for (const t of src.matchAll(TEST_RE)) {
    const open = t.index + t[0].length - 1, end = closeOf(src, open), body = src.slice(open, end);
    const accounts = t[3].split(",").map((x) => x.split(":")[0].trim()).filter((x) => /^[ab]$/.test(x)).map((x) => x.toUpperCase());
    const id = own(t[2], "테스트");
    if (id.includes(".")) throw new Error(`${spec}: 테스트 id 에 점이 있습니다 — 「${t[2]}」`);
    const steps = [];
    for (const s of body.matchAll(STEP_RE)) {
      const so = s.index + s[0].length - 1, sb = body.slice(so, closeOf(body, so));
      const sid = own(s[3], "단계");
      if (!sid.startsWith(`${id}.`)) throw new Error(`${spec}: 단계 ${sid} 가 테스트 ${id} 밖의 번호입니다`);
      const soft = softChecks(sb);
      const hard = hardIn(sb) || calls(sb);
      // ● 틀리면 멈춤 · ◐ expect.soft(판정하고 계속) · ○ note 만
      steps.push({ id: sid, title: s[3], cond: !!s[1], kind: hard ? "gate" : soft.length ? "record" : "note", soft });
    }
    tests.push({ id, spec, title: t[2], accounts, steps });
  }
  return {
    tests,
    // 대표 노트(title 없는 note)를 만드는 스펙이면 run.sh 가 뒤에 전사 대조를, 노트가 있으면 DB 판정을 붙입니다.
    db: /note\(\s*["']note["']/.test(src),
    transcript: /note\(\s*["']note["']\s*,\s*\{\s*url/.test(src),
  };
}

/** 두 실행의 단계를 맞춥니다. step_id 가 있으면 id, 옛 행(id 없음)은 id 머리를 뗀 테스트·단계 제목으로 id 를 찾습니다 —
 *  두 실행 어느 쪽이나 `known`(지금 스펙의 parseSpec 단계)에 같은 제목이 있으면 그 id.
 *  test+idx 로는 맞추지 않습니다 — 단계를 끼우거나 조건부 단계가 빠지면 어긋납니다. 행마다 `key` 를 붙여 돌려줍니다. */
export function alignSteps(steps, base = [], known = []) {
  const text = (s) => s.idx < 0 ? bare(s.test) : `${bare(s.test)} › ${bare(s.title)}`;
  const idOf = new Map();
  for (const s of [...known, ...steps, ...base]) if (s.step_id) idOf.set(text(s), s.step_id);
  const key = (s) => ({ ...s, key: s.step_id ?? idOf.get(text(s)) ?? `~${text(s)}` });
  return { steps: steps.map(key), baseline: base.map(key) };
}

/** 비교의 기준 실행. `base` 를 주면 그 실행, 아니면 같은 조합에서 이 실행 전의 마지막 통과.
 *  가짜 업체 실행과 진짜 실행은 서로의 기준이 되지 않습니다 — 소요·새 실패가 섞입니다(fakes 가 같은 배포끼리만). */
export function baselineRun(db, r, base) {
  const cols = `SELECT r.id, r.started_at, r.ended_at, r.deployment_id, d.act_server, d.act_ai, d.act_web
      FROM qa_runs r LEFT JOIN deployments d ON d.id = r.deployment_id`;
  if (base) return db.prepare(`${cols} WHERE r.id = ?`).get(base) ?? null;
  if (!r.combo) return null;
  return db.prepare(`${cols} WHERE r.combo = ? AND r.status = 'pass' AND r.started_at < ?
      AND ${fakesOf("d")} = (SELECT ${fakesOf("x")} FROM (SELECT 1) LEFT JOIN deployments x ON x.id = ?)
      ORDER BY r.started_at DESC LIMIT 1`).get(r.combo, r.started_at, r.deployment_id ?? null) ?? null;
}
/** 배포 `alias` 의 가짜 업체 집합을 정렬한 글자(`llm,soniox`). 진짜면 ''. 적은 순서가 달라도 같은 모드입니다. */
export const fakesOf = (alias) =>
  `COALESCE((SELECT group_concat(value, ',') FROM (SELECT value FROM json_each(${alias}.config, '$.fakes') ORDER BY value)), '')`;

function walkSteps(suite, out = []) {
  for (const s of suite.suites ?? []) walkSteps(s, out);
  for (const spec of suite.specs ?? [])
    for (const t of spec.tests ?? [])
      for (const r of (t.results ?? []).slice(-1))
        out.push({ test: spec.title, status: r.status, ms: r.duration, start: r.startTime, errors: r.errors ?? [], errorLocation: r.errorLocation,
          steps: (r.steps ?? []).filter((st) => (st.category ?? "test.step") === "test.step") });
  return out;
}
/** 저장하는 에러: ANSI 를 빼고 20줄·2,000자까지. 첫 줄만 두면 `?session=expired`(넷째 줄) 같은 증거가 사라집니다. */
export const clipError = (msg) => msg == null ? null
  : msg.replace(/\x1b\[[0-9;]*m/g, "").split("\n").slice(0, 20).join("\n").replace(/\s+$/, "").slice(0, 2000);
const plus = (iso, ms) => (iso && ms != null ? new Date(Date.parse(iso) + ms).toISOString() : null);
/** events.jsonl 의 `step` 줄 → `<test>\0<step>` 마다 { t0, t1, loc }. 끝 줄이 없으면(시간 초과) t1 은 비웁니다. */
function stepWindows(lines) {
  const w = new Map();
  for (const raw of lines) {
    let e; try { e = JSON.parse(raw); } catch { continue; }
    if (e.kind !== "step" || !e.step) continue;
    const k = `${e.test}\u0000${e.step}`;
    if (e.phase === "start") w.set(k, { t0: e.at, t1: null, loc: e.loc ?? null });
    else if (w.has(k) && !w.get(k).t1) w.get(k).t1 = e.at;
  }
  return w;
}

/** result.json(+ step 줄) → qa_steps 행. 단계 기록(kit 의 step())이 없는 옛 실행은 테스트 시작 + 앞 단계 소요의 합으로 어림합니다.
 *  어림인 것은 loc 가 빈 **단계 행(idx ≥ 0)** 뿐입니다. idx −1(테스트) 창은 늘 Playwright 가 잰 시작·소요이고 loc 는 에러 위치입니다.
 *  ponytail: 단계 밖에서 쓴 시간(옛 S1·S4 의 newMeeting 약 20초)은 모르므로 뒤 단계 창이 그만큼 앞당겨집니다. */
function stepRows(result, win = new Map()) {
  const out = [];
  for (const t of result ? (result.suites ?? []).flatMap((s) => walkSteps(s)) : []) {
    const tid = stepId(t.test);
    let cursor = t.start ?? null;
    t.steps.forEach((s, i) => {
      const sid = stepId(s.title), w = win.get(`${tid}\u0000${sid}`);
      const t0 = w?.t0 ?? cursor, t1 = w?.t1 ?? plus(t0, s.duration);
      cursor = plus(cursor, s.duration);
      out.push({ test: t.test, idx: i, title: s.title, status: s.error ? "failed" : "passed", ms: s.duration ?? null,
        error: clipError(s.error?.message), step_id: sid, loc: w?.loc ?? null, t0, t1 });
    });
    // 테스트 자체의 결과는 idx -1 로 — 단계가 다 통과해도 soft 실패로 테스트가 실패할 수 있고, 단계 밖 throw 는 여기에만 남습니다.
    const loc = t.errorLocation?.file ? `${relative("/qa", t.errorLocation.file)}:${t.errorLocation.line}` : null;
    out.push({ test: t.test, idx: -1, title: t.test, status: t.status, ms: t.ms ?? null,
      error: clipError(t.errors.map((e) => e.message ?? "").filter(Boolean).join("\n\n") || null), step_id: tid, loc, t0: t.start ?? null, t1: plus(t.start, t.ms) });
  }
  return out;
}

/** v5 앞에 끝난 실행의 비어 있는 t0·t1 만 result.json 으로 어림해 채웁니다. 다른 열·ended_at 은 건드리지 않습니다. 채운 행 수. */
export function qaWindows(db, id, dir) {
  let result; try { result = JSON.parse(readFileSync(join(dir, "result.json"), "utf8")); } catch { return 0; }
  const up = db.prepare("UPDATE qa_steps SET t0 = ?, t1 = ? WHERE run_id = ? AND test = ? AND idx = ? AND t0 IS NULL");
  let n = 0;
  for (const r of stepRows(result)) if (r.t0) n += up.run(r.t0, r.t1, id, r.test, r.idx).changes;
  return n;
}

export function qaFinish(db, id, exitCode, dir) {
  const read = (f) => { try { return JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { return null; } };
  const result = read("result.json");
  const st = result?.stats;
  const ev = existsSync(join(dir, "events.jsonl")) ? readFileSync(join(dir, "events.jsonl"), "utf8").split("\n") : [];
  const win = stepWindows(ev);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM qa_steps WHERE run_id = ?").run(id);
    db.prepare("DELETE FROM qa_checks WHERE run_id = ?").run(id);
    const ins = db.prepare(`INSERT OR REPLACE INTO qa_steps (run_id, test, idx, title, status, ms, error, step_id, loc, t0, t1)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    for (const r of stepRows(result, win))
      ins.run(id, r.test, r.idx, r.title, r.status, r.ms, r.error, r.step_id, r.loc, r.t0, r.t1);
    const tj = read("transcript.json");
    const txt = existsSync(join(dir, "transcript.txt")) ? readFileSync(join(dir, "transcript.txt"), "utf8") : "";
    const chk = db.prepare("INSERT OR REPLACE INTO qa_checks (run_id, name, verdict, summary) VALUES (?,?,?,?)");
    if (Array.isArray(tj)) for (const t of tj)
      chk.run(id, tj.length > 1 ? `transcript:${t.note}` : "transcript", t.verdict, JSON.stringify({
        note: t.note, heard: t.heard, total: t.total, mean: t.mean, labeled: t.labeled,
        misassigned: t.misassigned, voice_label: t.voice_label, reasons: t.reasons }));
    else if (txt.startsWith("SKIP")) chk.run(id, "transcript", "skip", JSON.stringify({ reason: txt.split("\n")[0].slice(5) }));
    // DB 판정 — check.sh 가 db.txt 끝에 남긴 `CHECK <이름>:<테스트> <pass|fail|skip> <요약>` 줄.
    const dbTxt = existsSync(join(dir, "db.txt")) ? readFileSync(join(dir, "db.txt"), "utf8") : "";
    for (const m of dbTxt.matchAll(/^CHECK (\S+) (pass|fail|skip) ?(.*)$/gm)) chk.run(id, m[1], m[2], m[3] ? JSON.stringify({ line: m[3] }) : null);
    // 동선이 브라우저에서 내린 판정(events.jsonl 의 verdict 가 있는 줄). 지금은 채팅 담당자 하나입니다.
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
    // 판정만 따로 한 장(전사 대조·채팅 담당자) — 작은 것이라 S3·로컬에 늘 남습니다.
    writeFileSync(join(dir, "checks.json"), JSON.stringify(db.prepare("SELECT name, verdict, summary FROM qa_checks WHERE run_id = ?").all(id)
      .map((c) => ({ ...c, summary: c.summary ? JSON.parse(c.summary) : null })), null, 1));
    return status;
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

// ── 조합 카드 ────────────────────────────────────────────────────────────────
/** 슬롯의 지금 기간(`:slot`). 내려가 있으면 NULL. */
export const PERIOD_OF_SLOT = "SELECT pd.period FROM slots ps JOIN deployments pd ON pd.id = ps.deployment_id WHERE ps.slot = :slot";
/** 조합의 끝난 실행(최신 먼저). `slot` 을 주면 그 슬롯의 지금 기간만 — 내려가 있으면 빈 목록.
 *  `fakes`(정렬한 가짜 업체 글자, 진짜는 '')를 주면 그 업체 모드만. 행마다 `fakes` 가 붙습니다. */
export function comboRuns(db, combo, { slot = null, limit = 12, fakes = null } = {}) {
  return db.prepare(`SELECT * FROM (SELECT r.*, d.period, ${fakesOf("d")} AS fakes FROM qa_runs r LEFT JOIN deployments d ON d.id = r.deployment_id
      WHERE r.combo = :combo AND r.status IN ('pass','fail') AND NOT ${INFRA} AND (:slot IS NULL OR d.period = (${PERIOD_OF_SLOT})))
      WHERE :fakes IS NULL OR fakes = :fakes ORDER BY started_at DESC LIMIT :limit`).all({ combo, slot, limit, fakes });
}
/** 확정 인프라 실행 — 끊김, 사전 점검에서 막힘, exp 로 증명된 토큰(report.py 의 digest.infra). 조합 카드·이력·예상 시간에서 빼고 따로 셉니다.
 *  추정(stale·추정 token)은 여기 들지 않고 실패에 남습니다(명세 3절 「실행 수준」). */
export const INFRA = `(r.status = 'cut' OR coalesce(r.cause, '') IN ('infra/cut','infra/preflight')
  OR coalesce(CASE WHEN json_valid(r.digest) THEN json_extract(r.digest, '$.infra') END, 0) = 1)`;
export function comboInfra(db, combo, { slot = null } = {}) {
  return db.prepare(`SELECT count(*) AS n FROM qa_runs r LEFT JOIN deployments d ON d.id = r.deployment_id
      WHERE r.combo = :combo AND r.status IN ('pass','fail','cut') AND ${INFRA} AND (:slot IS NULL OR d.period = (${PERIOD_OF_SLOT}))`).get({ combo, slot }).n;
}
/** 조합 카드의 통과·실패·인프라 수. 인프라는 확정 인프라(INFRA)뿐이고 추정은 실패에 남습니다. slot 을 주면 그 환경의 지금 기간만. */
export function comboCounts(db, combo, { slot = null } = {}) {
  const r = db.prepare(`SELECT sum(r.status = 'pass' AND NOT ${INFRA}) AS pass, sum(r.status = 'fail' AND NOT ${INFRA}) AS fail, sum(${INFRA}) AS infra
      FROM qa_runs r LEFT JOIN deployments d ON d.id = r.deployment_id
      WHERE r.combo = :combo AND r.status IN ('pass','fail','cut') AND (:slot IS NULL OR d.period = (${PERIOD_OF_SLOT}))`).get({ combo, slot });
  return { pass: r.pass ?? 0, fail: r.fail ?? 0, infra: r.infra ?? 0 };
}
/** report.py 의 digest.json → 단계마다 rule, 실행의 cause·digest. digest 는 DB 에 두어 prune·S3 만료 뒤에도 why·원인 카드가 열립니다. */
export function qaClassify(db, id, dg) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE qa_steps SET rule = NULL WHERE run_id = ?").run(id);
    const up = db.prepare("UPDATE qa_steps SET rule = ? WHERE run_id = ? AND test = ? AND idx = ?");
    for (const r of dg.rows ?? []) up.run(r.rule, id, r.test, r.idx);
    db.prepare("UPDATE qa_runs SET cause = ?, digest = ? WHERE id = ?").run(dg.cause ?? null, JSON.stringify(dg), id);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}
/** 슬롯의 지금 배포의 업체 모드(`comboRuns` 의 fakes 와 같은 글자). 내려가 있으면 null. */
export function slotFakes(db, slot) {
  return db.prepare(`SELECT ${fakesOf("d")} AS f FROM slots s JOIN deployments d ON d.id = s.deployment_id WHERE s.slot = ?`).get(slot)?.f ?? null;
}

// ── 대기열 ──────────────────────────────────────────────────────────────────
// 관제가 앞 실행이 끝나면 다음 것을 띄웁니다(server.mjs 의 pumpQueue). 서버가 다시 떠도 DB 에 남아 있습니다.
export function qaEnqueue(db, { slot, combo, specs = [], actor = actorNow(), source = "ui" }) {
  const id = `q_${ulid()}`, t = now();
  db.prepare(`INSERT INTO qa_runs (id, slot, combo, specs, actor, source, status, queued_at, started_at)
      VALUES (?,?,?,?,?,?,'queued',?,?)`).run(id, slot, combo, JSON.stringify(specs), actor, source, t, t);
  return id;
}
/** queued → starting. 다른 쪽이 먼저 가져갔거나 취소됐으면 false. */
export const qaDispatch = (db, id, pid) =>
  db.prepare("UPDATE qa_runs SET status = 'starting', pid = ? WHERE id = ? AND status = 'queued'").run(pid, id).changes > 0;
export const qaCancelQueued = (db, id, actor) =>
  db.prepare("UPDATE qa_runs SET status = 'cancelled', note = ?, ended_at = ? WHERE id = ? AND status = 'queued'")
    .run(`취소 · ${actor}`, now(), id).changes > 0;
/** run.sh 까지 못 간 것(seed 실패·환경 없음). running 이 된 것은 안 건드립니다 — 그건 qa-finish 가 닫습니다. */
export const qaAbandon = (db, id, note) =>
  db.prepare("UPDATE qa_runs SET status = 'cut', note = ?, ended_at = ? WHERE id = ? AND status IN ('queued','starting')")
    .run(note, now(), id).changes > 0;
/** 프로세스가 사라졌는데 running·starting 인 줄을 cut 으로. `alive` 는 부르는 쪽이 줍니다(/proc 을 봅니다). */
export function qaReap(db, alive) {
  let n = 0;
  for (const r of db.prepare("SELECT id, pid FROM qa_runs WHERE status IN ('running','starting')").all())
    if (!alive(r.pid)) n += db.prepare("UPDATE qa_runs SET status = 'cut', note = coalesce(note, '프로세스 없음'), ended_at = ? WHERE id = ? AND status IN ('running','starting')")
      .run(now(), r.id).changes;
  return n;
}
/** 실행 사유(취소 · 신호). 먼저 쓴 것이 남습니다 — 관제 취소 뒤에 오는 SIGTERM 이 「취소 · 누구」를 덮지 않게. */
export const qaNote = (db, id, text) =>
  db.prepare("UPDATE qa_runs SET note = coalesce(note, ?) WHERE id = ?").run(text, id).changes > 0;

// ── ECR ─────────────────────────────────────────────────────────────────────
const execAsync = (cmd, args, timeout = 15_000) => new Promise((ok) =>
  execFile(cmd, args, { encoding: "utf8", timeout }, (e, out) => ok(e ? "" : out)));
const ECR_REPO = { server: "heymoa-server", ai: "heymoa-ai" };   // web 은 소스 마운트라 이미지가 없습니다
let ecrCache = { at: 0, tags: {}, order: {} };
/** server·ai 의 ECR 태그(Set)와 올린 순서(최신 먼저 `{sha, at}`). 목록은 느려서(수백 ms) 60초 담아 둡니다. */
export async function ecrImages() {
  if (Date.now() - ecrCache.at < 60_000) return ecrCache;
  const tags = {}, order = {};
  for (const svc of Object.keys(ECR_REPO)) {
    const out = await execAsync("aws", ["ecr", "describe-images",
      "--repository-name", ECR_REPO[svc], "--region", "ap-northeast-2",
      "--query", "reverse(sort_by(imageDetails[?imageTags], &imagePushedAt))[].[imagePushedAt, join(' ', imageTags)]",
      "--output", "text"]);
    const rows = out.split("\n").map((l) => l.split("\t")).filter((r) => r[1]);
    tags[svc] = new Set(rows.flatMap((r) => r[1].split(" ")));
    // 박스는 server·ai 를 fetch 못 해서 origin/dev 가 낡아 있습니다. 올린 순서가 dev 의 최신입니다.
    order[svc] = rows.flatMap(([at, t]) => t.split(" ").filter((x) => SHA.test(x)).map((sha) => ({ sha, at })));
  }
  ecrCache = { at: Date.now(), tags, order };
  return ecrCache;
}

// ── 사전 점검 ── qa/run.sh 가 qa-start·seed 뒤, Playwright 앞에 부릅니다 ──────────
// 항목을 다 재고 preflight.json 에 적은 뒤 막을 것이 있으면 exit 1. 증거는 아래 순서로 첫 막음 항목입니다.
// 🔴 못 잰 값은 null(모름)입니다. 0 으로 쓰지 않습니다 — 「뒤처지지 않음」으로 읽힙니다.
const DUMMY_KEYS = { SONIOX_API_KEY: "lab-fake-soniox-key", PYANNOTE_API_KEY: "local-pyannote-key", LLM_API_KEY: "dev-test" };
const KEY_OF = { soniox: ["server", "SONIOX_API_KEY"], pyannote: ["server", "PYANNOTE_API_KEY"], llm: ["ai", "LLM_API_KEY"] };
const GiB = 1073741824;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function httpStatus(url, headers = {}) {
  try { return (await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(10_000) })).status; } catch { return null; }
}
/** git 이 0 이면 true, 1 이면 false, 그 밖(모르는 커밋 등)은 null. */
function gitYes(dir, args) {
  try { execFileSync("git", ["-C", dir, ...args], { stdio: "ignore", timeout: 5_000 }); return true; }
  catch (e) { return e.status === 1 ? false : null; }
}

/** 같은 조합·같은 업체 모드에서 그 서비스를 **지정하지 않고**(req NULL) 통과한 마지막 실행의 SHA — stale 비교의 기준.
 *  web 은 dev 위의 커밋을 지정한 통과도 기준입니다(`src` 로 origin/dev 조상인지 봄) — smoke 통과는 전부 web 을 dev 커밋으로 지정했습니다(L-154).
 *  앞선 브랜치를 지정한 통과는 여전히 빠집니다. report.py 의 stale_base 와 같은 규칙입니다. */
function behindBase(db, qr, dep, svc, src = null) {
  if (!qr?.combo) return null;
  const rows = db.prepare(`SELECT d.act_${svc} AS sha, d.req_${svc} AS req, r.id FROM qa_runs r JOIN deployments d ON d.id = r.deployment_id
      WHERE r.combo = ? AND r.status = 'pass' AND r.id <> ? AND r.started_at < ?
        AND ${fakesOf("d")} = (SELECT ${fakesOf("x")} FROM deployments x WHERE x.id = ?)
      ORDER BY r.started_at DESC LIMIT 20`).all(qr.combo, qr.id, qr.started_at, dep.id);
  return rows.find((r) => r.sha && (r.req == null || (svc === "web" && src && gitYes(src, ["merge-base", "--is-ancestor", r.req, "origin/dev"])))) ?? null;
}

/** `fetch: false` 는 관제 화면용 — 마지막으로 받은 origin/dev 로만 셉니다(4초 폴링에 git fetch 를 걸지 않습니다). */
export async function behind(db, slot, dep, qr, { fetch = true } = {}) {
  const out = {};
  const { order } = await ecrImages();
  for (const svc of ["web", "server", "ai"]) {
    const act = dep[`act_${svc}`];
    const src = svc === "web" ? webSource(inspect(`${proj(slot)}-web-1`))?.src : null;
    // 10초 안에 못 받으면 마지막으로 받은 origin/dev 로 셉니다 — 그 시각을 같이 적습니다.
    if (fetch && src && SHA.test(act ?? "")) run("git", ["-C", src, "fetch", "-q", "origin", "dev"], { timeout: 10_000 });
    const base = behindBase(db, qr, dep, svc, src);
    const o = { act, req: dep[`req_${svc}`] ?? null, asked: null, dev: null, base: base?.sha ?? null, baseRun: base?.id ?? null, older: null };
    // 「지정」 = 사람이 SHA 를 골랐다. lab up 은 안 댄 서비스도 dev 최신을 SHA 로 풀어 req 에 적으므로(L-151) req 만으로는 못 가릅니다.
    // 배포 시작 때의 dev 최신(web: 그 시각 origin/dev, server·ai: 그 시각 전에 ECR 에 마지막으로 올라온 것)과 같으면 기본값입니다(L-154).
    const devAt = !o.req ? null : svc === "web"
      ? (src ? run("git", ["-C", src, "rev-list", "-1", `--before=${dep.started_at}`, "origin/dev"]) : null)
      : order[svc]?.find((x) => Date.parse(x.at) <= Date.parse(dep.started_at))?.sha ?? null;
    o.asked = !o.req ? false : devAt ? o.req !== devAt : null;
    if (svc === "web") {
      if (src && SHA.test(act ?? "")) {
        const fh = run("git", ["-C", src, "rev-parse", "--path-format=absolute", "--git-path", "FETCH_HEAD"]);
        o.fetchedAt = fh && existsSync(fh) ? new Date(statSync(fh).mtimeMs).toISOString() : null;
        const n = run("git", ["-C", src, "rev-list", "--count", `${act}..origin/dev`]);
        o.dev = n == null ? null : Number(n);
        if (o.base) o.older = o.base === act ? false : gitYes(src, ["merge-base", "--is-ancestor", act, o.base]);
      }
    } else {
      const at = (sha) => order[svc]?.find((x) => x.sha === sha)?.at ?? null;
      const a = at(act);
      if (a) o.dev = new Set(order[svc].filter((x) => x.at > a).map((x) => x.at)).size;
      const b = o.base && at(o.base);
      if (a && b) o.older = o.base !== act && a < b;
    }
    // 뒤처짐은 막지 않고 딱지만. 일부러 옛 SHA 를 지정했으면 「옛 버전(지정)」. 지정인지 모르면(asked null) 지정으로 읽습니다 — stale 을 걸지 않는 쪽.
    if (o.dev > 0 || o.older) o.tag = o.asked !== false ? `${svc} 옛 버전(지정)` : o.dev > 0 ? `${svc} ↓${o.dev}` : `${svc} 기준보다 옛것`;
    out[svc] = o;
  }
  return out;
}

export async function preflight(db, slot, { dir = null, seedExit = null, env = process.env } = {}) {
  const items = [];
  const add = (id, block, value, ev, tag = null) => items.push({ id, block: !!block, tag, value, ev });
  const envVars = envFile(join(ROOT, "envs", envName(slot), ".env")) ?? {};
  const origin = envVars.LAB_ORIGIN ?? null;
  const dep = db.prepare("SELECT d.* FROM slots s JOIN deployments d ON d.id = s.deployment_id WHERE s.slot = ?").get(slot) ?? null;
  let runId = null;
  try { runId = JSON.parse(readFileSync(join(dir, "deploy.json"), "utf8")).run; } catch { /* ./lab qa preflight N — 실행 없이 */ }
  const qr = runId ? db.prepare("SELECT * FROM qa_runs WHERE id = ?").get(runId) : null;

  const allow = env.QA_ALLOW_FAILED_DEPLOY === "1";
  const failed = !dep || dep.status === "failed";
  add("pf:deploy", failed && !allow, dep ? `${dep.id} ${dep.status}` : null, `pf:deploy ${dep?.id ?? "없음"}`,
    failed && allow ? "실패 배포(억지로)" : null);

  // web 이 죽어 있으면 Cloudflare 502 화면에서 클릭을 15초씩 기다리다 흩어진 실패만 남깁니다(2026-09-23). 5분 기다립니다.
  let web = null;
  if (origin) for (const end = Date.now() + 5 * 60_000; ;) {
    web = await httpStatus(`${origin}/`);
    if (web === 200 || Date.now() > end) break;
    await sleep(5_000);
  }
  add("pf:web", web !== 200, web, `pf:web ${origin ?? "공개 주소 없음"} ${web ?? "응답 없음"}`);

  if (seedExit != null) add("pf:seed", seedExit !== 0, seedExit, `pf:seed exit ${seedExit} (seed.log)`);

  // 테스트가 쓸 그 state 로 묻습니다(QA_STATE_A/B 덮어쓰기 포함). 토큰 값은 적지 않고 exp 만 — infra/token 확정의 근거입니다.
  const tokens = {};
  for (const who of ["A", "B"]) {
    const p = resolve(join(ROOT, "qa"), env[`QA_STATE_${who}`] || `state/${envName(slot)}-${who.toLowerCase()}.json`);
    let c = null, exp = null;
    try {
      c = JSON.parse(readFileSync(p, "utf8")).cookies.find((x) => x.name === "access_token");
      exp = new Date(JSON.parse(Buffer.from(c.value.split(".")[1], "base64url")).exp * 1000).toISOString();
    } catch { /* 파일·쿠키가 없으면 state 없음 */ }
    tokens[who] = { status: c && origin ? await httpStatus(`${origin}/v1/users/me`, { Cookie: `${c.name}=${c.value}` }) : null,
      exp, state: relative(join(ROOT, "qa"), p) };
  }
  const badTok = Object.entries(tokens).find(([, t]) => t.status !== 200);
  add("pf:token", badTok, tokens, badTok ? `pf:token ${badTok[0]} ${badTok[1].status ?? "state 없음"}` : "pf:token A·B 200");

  // 가짜가 아닌 업체의 키가 비었거나 compose 더미 기본값이면 진짜 업체 실행이 첫 요청에서 깨집니다. 이름만 적습니다.
  const fakes = (envVars.LAB_FAKE ?? "").split(",").filter(Boolean);
  const bad = [];
  for (const [vendor, [svc, key]] of Object.entries(KEY_OF)) {
    if (fakes.includes(vendor)) continue;
    const val = (inspect(`${proj(slot)}-${svc}-1`)?.Config?.Env ?? []).find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
    if (!val || val === DUMMY_KEYS[key]) bad.push(key);
  }
  add("pf:keys", bad.length, bad, `pf:keys ${bad.join(",") || "ok"}`);

  const ses = sesGuard(slot);
  add("pf:ses", ses.bad.length, ses, `pf:ses ${ses.bad[0] ?? (ses.enabled ? "ministack" : "발송 꺼짐")}`);

  let free = null;
  try { const st = statfsSync("/"); free = Number(st.bavail) * Number(st.bsize); } catch { /* 모름 */ }
  add("pf:disk", free != null && free < 3 * GiB, free, `pf:disk 여유 ${free == null ? "모름" : (free / GiB).toFixed(1) + "GiB"}`,
    free != null && free < 10 * GiB ? `디스크 ${(free / GiB).toFixed(1)}GiB` : null);

  const b = dep ? await behind(db, slot, dep, qr) : null;
  const tags = b ? Object.values(b).map((x) => x.tag).filter(Boolean) : [];
  add("pf:behind", false, b, `pf:behind ${tags.join(" · ") || "없음"}`, tags.join(" · ") || null);

  const lab = labSha();
  add("pf:lab", false, { sha: lab?.replace(/\+dirty$/, "") ?? null, dirty: !!lab?.endsWith("+dirty") }, `pf:lab ${lab?.slice(0, 8) ?? "모름"}`);

  const blocked = items.filter((i) => i.block).map((i) => i.id);
  const pf = { at: now(), slot: envName(slot), run: runId, blocked, evidence: items.find((i) => i.block)?.ev ?? null, items };
  if (dir) writeFileSync(join(dir, "preflight.json"), JSON.stringify(pf, null, 1));
  // 막혔으면 이 실행의 원인은 확정 infra/preflight 입니다. 3단계의 분류(qa-observe)도 같은 값을 씁니다.
  if (qr && blocked.length) {
    db.prepare("UPDATE qa_runs SET cause = 'infra/preflight' WHERE id = ?").run(qr.id);
    qaNote(db, qr.id, pf.evidence);
  }
  return pf;
}

// ── 보관 ────────────────────────────────────────────────────────────────────
// S3 가 정본이고, 필요한 것만 남깁니다(결정사항 L-「QA 실행 보관」).
//   작은 것(report·result·transcript·checks·events·logs·stdout·steps 캡처·db.txt·deploy.json) — 늘 남깁니다(S3·로컬)
//   큰 것 셋(영상 *.webm · trace.zip · html/) — **실패·끊김에만.** 통과는 올리지 않고 로컬에서도 지웁니다.
//     예외: 조합마다 가장 최근 통과 1건의 영상은 비교 기준으로 남깁니다.
//   로컬 — 최근 KEEP 건만. 나머지는 폴더마다 S3 목록 한 번으로 크기까지 맞춰 본 뒤 폴더째 지웁니다(DB 행은 남습니다).
export const QA_RUNS = join(ROOT, "qa", "runs");
export const QA_S3 = process.env.LAB_QA_S3 ?? "s3://heymoa-lab/qa/runs";
export const KEEP = Number(process.env.LAB_QA_KEEP ?? 20);
const RUN_DIR = /^\d{8}T\d{6}Z$/;
const runTime = (id) => Date.parse(id.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
export const isBig = (path) => path.startsWith("html/") || path.endsWith("trace.zip") || path.endsWith(".webm");
function walkFiles(root, rel = "", out = []) {
  let entries = [];
  try { entries = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walkFiles(root, r, out);
    else if (e.isFile()) out.push({ path: r, size: statSync(join(root, r)).size });
  }
  return out;
}
/** 폴더 하나의 결과와 조합. DB 에 없으면(DB 이전 실행) exit 파일과 result.json 으로. */
function runInfo(db, id) {
  const row = db.prepare("SELECT status, combo, specs FROM qa_runs WHERE id = ?").get(id);
  const dir = join(QA_RUNS, id);
  let status = row?.status;
  if (!status || status === "running") {
    const exit = existsSync(join(dir, "exit")) ? readFileSync(join(dir, "exit"), "utf8").trim() : "";
    status = exit === "" ? (row?.status === "running" ? "running" : "cut") : exit === "0" ? "pass" : "fail";
  }
  let key = row?.combo ?? (row?.specs ? JSON.parse(row.specs).join("+") : null);
  if (!key) {
    try { const argv = JSON.parse(readFileSync(join(dir, "result.json"), "utf8")).config?.argv ?? []; key = argv.slice(argv.indexOf("test") + 1).filter((x) => x.endsWith(".ts")).join("+"); }
    catch { key = "?"; }
  }
  return { status, key };
}
/** 무엇을 지울지. `drop` 은 규칙상 버리는 큰 것(통과 실행) — S3 를 안 봅니다. `evict` 는 KEEP 밖이라 폴더째 — S3 확인 뒤에만. */
export function prunePlan(db, { keep = KEEP } = {}) {
  const ids = (existsSync(QA_RUNS) ? readdirSync(QA_RUNS) : []).filter((d) => RUN_DIR.test(d)).sort().reverse();
  const live = new Set(db.prepare("SELECT id FROM qa_runs WHERE status IN ('running','starting')").all().map((r) => r.id));
  const infos = ids.map((id) => ({ id, ...runInfo(db, id) }));
  const latestPass = new Map();
  for (const r of infos) if (r.status === "pass" && !latestPass.has(r.key)) latestPass.set(r.key, r.id);
  const out = [];
  infos.forEach((r, i) => {
    // 끝을 못 본 실행은 하루 안이면 아직 돌 수 있습니다.
    if (live.has(r.id) || r.status === "running" || (r.status === "cut" && Date.now() - runTime(r.id) < 86_400_000 && !existsSync(join(QA_RUNS, r.id, "exit")))) return;
    const files = walkFiles(join(QA_RUNS, r.id));
    const drop = r.status === "pass"
      ? files.filter((f) => isBig(f.path) && !(f.path.endsWith(".webm") && latestPass.get(r.key) === r.id)) : [];
    const evict = i >= keep ? files.filter((f) => !drop.includes(f)) : [];
    if (drop.length || evict.length)
      out.push({ id: r.id, status: r.status, key: r.key, drop, evict, bytes: [...drop, ...evict].reduce((a, f) => a + f.size, 0) });
  });
  return out;
}
function sh(cmd, args) {
  return new Promise((res) => {
    const c = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("close", (code) => res(code === 0 ? out.trim() : null));
    c.on("error", () => res(null));
  });
}
/** S3 에 같은 크기로 있나 — 실행 폴더마다 목록 한 번(`aws s3 ls --recursive`). 파일마다 head-object 를 부르던 때는
 *  trace 조각이 많은 실행 하나에 수 분이 걸렸습니다(2026-09-25). 목록이 실패하면 아무것도 확인되지 않아 지우지 않습니다. */
async function inS3(id, files) {
  const out = await sh("aws", ["s3", "ls", "--recursive", "--region", "ap-northeast-2", `${QA_S3}/${id}/`]);
  const [, , base] = /^s3:\/\/([^/]+)\/(.+)$/.exec(QA_S3);
  const size = new Map();
  // `2026-09-25 09:22:33       1019 qa/runs/<ID>/checks.json` — 이름에 공백이 있어도 넷째 칸부터가 키입니다.
  for (const l of (out ?? "").split("\n")) {
    const m = /^\S+\s+\S+\s+(\d+)\s(.+)$/.exec(l);
    if (m) size.set(m[2], Number(m[1]));
  }
  return new Set(files.filter((f) => size.get(`${base}/${id}/${f.path}`) === f.size).map((f) => f.path));
}
export async function prune(db, plan, { dryRun = false, log = console.log } = {}) {
  let freed = 0, kept = 0;
  for (const r of plan) {
    const verified = r.evict.length ? await inS3(r.id, r.evict) : new Set();
    const evict = r.evict.filter((f) => verified.has(f.path));
    const miss = r.evict.filter((f) => !verified.has(f.path));
    const gone = [...r.drop, ...evict];
    const bytes = gone.reduce((a, f) => a + f.size, 0);
    log(`${dryRun ? "(시험) " : ""}${r.id} ${r.status} ${r.key} — 규칙상 버림 ${r.drop.length}개 · S3 확인 뒤 지움 ${evict.length}개 · ` +
      `${(bytes / 1048576).toFixed(1)} MB${miss.length ? ` · S3 에 없어 남김 ${miss.length}개 (${miss.slice(0, 3).map((f) => f.path).join(", ")})` : ""}`);
    kept += miss.length;
    if (dryRun) { freed += bytes; continue; }
    const failed = [];
    for (const f of gone) { try { rmSync(join(QA_RUNS, r.id, f.path)); freed += f.size; } catch (e) { failed.push(`${f.path} ${e.code}`); } }
    removeEmptyDirs(join(QA_RUNS, r.id));
    if (existsSync(join(QA_RUNS, r.id)))
      writeFileSync(join(QA_RUNS, r.id, "pruned.json"), JSON.stringify({ at: now(), s3: `${QA_S3}/${r.id}/`,
        dropped: r.drop.map((f) => f.path), evicted: evict.map((f) => f.path), kept_not_in_s3: miss.map((f) => f.path), failed }, null, 1));
    db.prepare("UPDATE qa_runs SET pruned_at = ? WHERE id = ?").run(now(), r.id);
    if (failed.length) log(`  ✗ 못 지운 파일 ${failed.length}개 (${failed[0]}) — sudo chown -R $(id -u) qa/runs/${r.id}`);
  }
  return { freed, kept };
}
function removeEmptyDirs(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) if (e.isDirectory()) removeEmptyDirs(join(dir, e.name));
  try { rmdirSync(dir); } catch { /* 비지 않았으면 남습니다 */ }
}

// ── CLI ─────────────────────────────────────────────────────────────────────
const HELP = `labdb — 관제 DB (${DB_PATH})

쓰기 (lab · qa/run.sh 가 부릅니다)
  deploy-start <slot> <up|restart> [server=SHA|local] [ai=…] [web=…]   → dep_ID 를 찍습니다
  deploy-finish <dep_ID> <exit> [why] 도는 것을 읽어 기록. 요청≠실제·SES 가드(L-158)를 어기면 failed 로 남기고 exit 3
  ses-precheck                      stdin 의 compose config(JSON) 로 SES 가드(L-158) — 어기면 exit 3 (lab 이 띄우기 전에)
  ses-guard <slot>                  도는 server 의 초대 메일 발송 켜짐 true|false (run.sh QA_MAIL)
  slot-down <slot>                  지금 배포·데이터 세대를 끝냅니다
  data-reset <slot>                 데이터 세대를 새로 (lab reset)
  web-stale <slot>                  web 소스가 컨테이너보다 새것이면 exit 0, 아니면 1
  qa-start <RUN> <slot> <dir> [--combo C] [--pid P] [--queue q_ID] [spec…]
                                    running 으로 등록, <dir>/deploy.json. 실패 배포여도 등록합니다(막는 것은 preflight)
  preflight <slot> [<dir>] [--seed-exit N]
                                    사전 점검 pf:deploy·web·seed·token·keys·disk·behind·lab → <dir>/preflight.json.
                                    막을 것이 있으면 exit 1 · 실행의 cause=infra/preflight · note=첫 증거
                                    (실패 배포를 억지로: QA_ALLOW_FAILED_DEPLOY=1 · state 바꾸기: QA_STATE_A/B)
  qa-note <RUN> <사유>              끊긴·취소 사유. 먼저 쓴 것이 남습니다
  qa-finish <RUN> <exit> <dir>      result.json·transcript.json·events.jsonl 을 읽어 결과를 채웁니다
  qa-windows [<RUN> <dir>]         창(t0·t1)이 빈 옛 실행 행을 result.json 으로 어림해 채웁니다 (다른 열은 그대로)
  qa-observe <RUN> <dir>            report.py 가 쓴 observations.json 을 판정 observations 로 (없으면 지움),
                                    digest.json 을 qa_runs.cause·digest 와 qa_steps.rule 로
  qa-enqueue <slot> <조합> [spec…]   대기열에 넣습니다(q_ID). 관제가 앞 실행이 끝나면 띄웁니다
  qa-dequeue <q_ID>                 대기 중인 것을 취소
  qa-prune [--dry-run] [--keep N]  보관 규칙: 통과 실행의 영상·trace·html 을 버리고(조합마다 최신 통과 영상 1건은 남김),
                                    최근 N건(기본 ${KEEP}) 밖은 폴더마다 S3 목록 한 번으로 크기를 맞춰 본 뒤 폴더째 지웁니다

읽기
  deploys [slot] [n]                배포 이력 (최신순)
  runs [n]                          QA 실행 (최신순) · 상태(인프라 = 확정 인프라) · 가짜 · 원인 규칙(추정은 ?)과 첫 실패 ref
  show <dep_…|data_…|RUN ID>        한 줄 전부 (JSON · 저장값 그대로라 시각은 UTC)
  show <F1.8|F1>                    그 단계·테스트의 업체 모드별 최근 20회 (결과 · 초 · 규칙)
  id <접두>                         <접두>_<ULID> 하나 (DB 안 씀 · 활동 기록 act_)

실행자: LAB_ACTOR (관제가 이메일을 넣습니다) → 없으면 $USER`;

function main(argv) {
  const [cmd, ...a] = argv;
  if (!cmd || cmd === "help" || cmd === "--help") { console.log(HELP); return 0; }
  // DB 를 안 엽니다 — lab 의 audit_write 가 줄마다 부릅니다.
  if (cmd === "id") { if (!/^[a-z]+$/.test(a[0] ?? "")) throw new Error("usage: id <접두>"); console.log(`${a[0]}_${ulid()}`); return 0; }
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
      const d = finishDeployment(db, a[0], Number(a[1] ?? 0), a[2]);
      console.log(line(d) + (d.gen ? ` · 데이터 ${d.gen}` : ""));
      for (const e of d.errors) console.log(`  ✗ ${e}`);
      return d.mismatch ? 3 : 0;
    }
    case "ses-guard": {   // run.sh 의 QA_MAIL — 도는 server 의 발송 켜짐(배포 가드와 같은 판정)
      console.log(sesGuard(slotArg(a[0])).enabled ? "true" : "false");
      return 0;
    }
    case "ses-precheck": {   // lab 이 compose up 전에 — stdin 은 `docker compose config --format json`. 어기면 띄우지 않습니다.
      const s = JSON.parse(readFileSync(0, "utf8")).services?.server;
      if (!s) return 0;
      const env = Object.fromEntries(Object.entries(s.environment ?? {}).map(([k, v]) => [k, v ?? ""]));
      const { bad } = sesViolations(env, (s.volumes ?? []).find((v) => v.target === "/root/.aws")?.source ?? null);
      for (const b of bad) console.log(`  ✗ ${b}`);
      return bad.length ? 3 : 0;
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
      let combo = null, pid = null, queue = null;
      const specs = [];
      for (let i = 3; i < a.length; i++) {
        if (a[i] === "--combo") combo = a[++i] || null;
        else if (a[i] === "--pid") pid = Number(a[++i]) || null;
        else if (a[i] === "--queue") queue = a[++i] || null;
        else specs.push(a[i]);
      }
      const q = queue ? db.prepare("SELECT * FROM qa_runs WHERE id = ? AND status IN ('queued','starting')").get(queue) : null;
      if (queue && !q) { console.error(`✗ 대기열의 ${queue} 가 없습니다 — 취소됐습니다`); return 5; }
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
      // 실패 배포여도 행은 만듭니다 — 막는 것은 preflight 의 pf:deploy 이고, 막힌 실행도 목록·증거가 남습니다.
      dep = db.prepare("SELECT d.* FROM slots s JOIN deployments d ON d.id = s.deployment_id WHERE s.slot = ?").get(slot);
      const gen = ensureDataGen(db, slot);
      // 테스트 코드(qa/tests)의 판. 기준 실행과 견줄 때 「lab a→b」로 씁니다.
      const sha = labSha();
      if (q) {
        // 대기열에서 온 것: 같은 줄을 RUN ID 로 바꿔 씁니다 — 넣은 사람·넣은 시각이 남습니다.
        db.prepare(`UPDATE qa_runs SET id = ?, deployment_id = ?, data_gen_id = ?, specs = ?, pid = ?, status = 'running', started_at = ?, lab_sha = ?
            WHERE id = ?`).run(id, dep.id, gen, JSON.stringify(specs), pid, now(), sha, queue);
      } else {
        db.prepare(`INSERT INTO qa_runs (id, slot, deployment_id, data_gen_id, combo, specs, actor, source, pid, status, started_at, lab_sha)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, slot, dep.id, gen, combo, JSON.stringify(specs), actorNow(), process.env.QA_SOURCE || "cli", pid, "running", now(), sha);
      }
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
    case "qa-note": {
      if (!a[0] || !a[1]) throw new Error("usage: qa-note <RUN> <사유>");
      qaNote(db, a[0], a.slice(1).join(" "));
      return 0;
    }
    case "preflight": {
      const slot = slotArg(a[0]);
      const dir = a[1] && !a[1].startsWith("--") ? resolve(a[1]) : null;
      const k = a.indexOf("--seed-exit");
      return preflight(db, slot, { dir, seedExit: k >= 0 ? Number(a[k + 1]) : null }).then((pf) => {
        for (const i of pf.items) console.log(`${i.block ? "✗" : i.tag ? "·" : "✓"} ${i.ev}${i.tag && i.id !== "pf:behind" ? ` · ${i.tag}` : ""}`);
        return pf.blocked.length ? 1 : 0;
      });
    }
    case "qa-windows": {
      // 인자 없으면 창이 빈 실행 중 로컬에 result.json 이 남은 것 전부. 원자료가 지워진 실행은 비운 채 둡니다.
      const ids = a.length ? [a[0]] : db.prepare("SELECT DISTINCT run_id FROM qa_steps WHERE t0 IS NULL").all().map((r) => r.run_id);
      for (const r of ids) console.log(`${r} ${qaWindows(db, r, a[1] ? resolve(a[1]) : join(QA_RUNS, r))}`);
      return 0;
    }
    case "qa-finish": {
      const code = a[1] === "" || a[1] === undefined ? null : Number(a[1]);
      console.log(qaFinish(db, a[0], code, resolve(a[2])));
      return 0;
    }
    case "qa-observe": {
      let items = null;
      try { items = JSON.parse(readFileSync(join(resolve(a[1]), "observations.json"), "utf8")); } catch { /* 없으면 관찰 없음 */ }
      db.prepare("DELETE FROM qa_checks WHERE run_id = ? AND name = 'observations'").run(a[0]);
      if (items?.length) db.prepare("INSERT INTO qa_checks (run_id, name, verdict, summary) VALUES (?, 'observations', 'note', ?)")
        .run(a[0], JSON.stringify({ items }));
      // 분류(report.py 가 qa-finish 뒤에 쓴 digest.json) — qaFinish 에 합치지 않습니다. 판정(checks)이 먼저 있어야 분류할 수 있습니다.
      let dg = null;
      try { dg = JSON.parse(readFileSync(join(resolve(a[1]), "digest.json"), "utf8")); } catch { /* digest 가 없으면 분류 없음 */ }
      if (dg) qaClassify(db, a[0], dg);
      console.log(items?.length ?? 0);
      return 0;
    }
    case "qa-enqueue": {
      const [slotRaw, combo, ...specs] = a;
      if (!combo) throw new Error("usage: qa-enqueue <slot> <조합> [스펙…]");
      console.log(qaEnqueue(db, { slot: slotArg(slotRaw), combo, specs, source: process.env.QA_SOURCE || "cli" }));
      return 0;
    }
    case "qa-dequeue": {
      if (!qaCancelQueued(db, a[0], actorNow())) { console.error(`대기 중이 아닙니다: ${a[0]}`); return 1; }
      return 0;
    }
    case "qa-prune": {
      const k = a.indexOf("--keep");
      const plan = prunePlan(db, { keep: k >= 0 ? Number(a[k + 1]) : KEEP });
      if (!plan.length) { console.log("지울 것 없음"); return 0; }
      const dryRun = a.includes("--dry-run");
      return prune(db, plan, { dryRun }).then(({ freed, kept }) => {
        console.log(`${dryRun ? "(시험) " : ""}합계 ${(freed / 1073741824).toFixed(2)} GiB 회수 · S3 에 없어 남긴 파일 ${kept}개`);
        return 0;
      });
    }
    case "deploys": {
      const rows = a[0]
        ? db.prepare("SELECT * FROM deployments WHERE slot = ? ORDER BY started_at DESC LIMIT ?").all(slotArg(a[0]), Number(a[1] ?? 20))
        : db.prepare("SELECT * FROM deployments ORDER BY started_at DESC LIMIT ?").all(Number(a[1] ?? 20));
      for (const d of rows)
        console.log(`${kst(d.started_at)} ${envName(d.slot)} ${d.id} ${d.action.padEnd(7)} ${d.status.padEnd(8)} ` +
          `server ${short(d.act_server)} · ai ${short(d.act_ai)} · web ${short(d.act_web)} · ${d.actor ?? "—"}` +
          `${d.ended_at ? "" : " ← 지금"}${d.note ? `\n    ${d.status === "failed" ? "✗" : "·"} ${d.note}` : ""}`);
      return 0;
    }
    case "runs": {
      // 상태 칸의 「인프라」는 확정 인프라(카드에서 따로 세는 것). 규칙 칸은 원인(추정이면 ?)과 첫 실패 ref.
      for (const r of db.prepare(`SELECT r.*, ${INFRA} AS infra, ${fakesOf("d")} AS fakes FROM qa_runs r LEFT JOIN deployments d ON d.id = r.deployment_id
          ORDER BY r.started_at DESC LIMIT ?`).all(Number(a[0] ?? 20))) {
        let dg = null; try { dg = JSON.parse(r.digest); } catch { /* 분류 전 실행 */ }
        const state = r.status === "fail" && r.infra ? "인프라 " : r.status.padEnd(7);   // 한글은 두 칸이라 넓이로 맞춥니다
        const cause = r.cause ? `${r.cause}${dg?.sure === "추정" ? "?" : ""}${dg?.ref ? ` #${dg.ref}` : ""}` : "";
        console.log(`${kst(r.started_at)} ${r.id} ${envName(r.slot)} ${(r.combo ?? JSON.parse(r.specs).join("+")).padEnd(13)} ${state} ` +
          `${r.fakes ? "가짜 " : ""}${cause.padEnd(28)} ${r.deployment_id ?? "—"} ${r.actor ?? "—"}`);
      }
      return 0;
    }
    case "show": {
      const id = a[0] ?? "";
      if (/^[A-Z]\d+(\.\d+)?$/.test(id)) {
        // 테스트·단계 하나의 업체 모드별 최근 20회 — 가짜와 진짜의 소요를 한 표에 섞지 않습니다.
        // id 가 붙기 전 행은 id 를 뗀 테스트·단계 제목으로 찾습니다(L-150: id 뒤 글자는 옛 제목 그대로).
        const named = db.prepare("SELECT test, title FROM qa_steps WHERE step_id = ? ORDER BY run_id DESC LIMIT 1").get(id);
        const rows = db.prepare(`SELECT s.run_id, s.status, s.ms, s.rule, d.act_web, ${fakesOf("d")} AS fakes
            FROM qa_steps s JOIN qa_runs r ON r.id = s.run_id LEFT JOIN deployments d ON d.id = r.deployment_id
            WHERE s.step_id = :id OR (s.step_id IS NULL AND s.test = :test AND s.title = :title AND (s.idx < 0) = :whole)
            ORDER BY s.run_id DESC`).all({ id, test: bare(named?.test), title: id.includes(".") ? bare(named?.title) : bare(named?.test), whole: id.includes(".") ? 0 : 1 });
        if (!rows.length) { console.error(`${id} 를 돈 실행이 없습니다`); return 1; }
        const modes = [...new Set(rows.map((r) => r.fakes))];
        for (const m of modes) {
          console.log(`${m ? `가짜 ${m}` : "진짜"}\nRUN               결과     초     web      규칙`);
          for (const r of rows.filter((x) => x.fakes === m).slice(0, 20))
            console.log(`${r.run_id}  ${r.status.padEnd(7)} ${r.ms == null ? "    —" : String(Math.round(r.ms / 1000)).padStart(5)}  ${short(r.act_web).padEnd(8)} ${r.rule ?? "—"}`);
        }
        return 0;
      }
      const row = id.startsWith("dep_") ? db.prepare("SELECT * FROM deployments WHERE id = ?").get(id)
        : id.startsWith("data_") ? db.prepare("SELECT * FROM data_generations WHERE id = ?").get(id)
        : db.prepare("SELECT * FROM qa_runs WHERE id = ?").get(id);
      if (!row) { console.error(`없습니다: ${id}`); return 1; }
      if (!id.startsWith("dep_") && !id.startsWith("data_")) {
        row.checks = db.prepare("SELECT name, verdict, summary FROM qa_checks WHERE run_id = ?").all(id);
        row.steps = db.prepare("SELECT test, idx, step_id, title, status, ms, t0, t1, loc, rule, error FROM qa_steps WHERE run_id = ? ORDER BY test, idx").all(id);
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
  Promise.resolve().then(() => main(process.argv.slice(2))).then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(`✗ labdb: ${e.message}`); process.exitCode = 1; });
}
