#!/usr/bin/env node
/**
 * heymoa-lab 관제 — 랩을 브라우저에서 보고 만지는 자리.
 *
 * **의존이 없습니다.** node 내장 모듈만 씁니다 (`node:http`·`node:child_process`).
 * 이 상자에 이미 node 가 있어야 하는 이유(web)가 있고, 그 위에 npm 트리를 얹지 않습니다 —
 * 이 서비스가 하는 일의 전부는 `./lab` 을 대신 불러 주고 그 출력을 흘려보내는 것입니다.
 *
 * **무엇이 떠 있나는 도커가, 노브는 `envs/env-00N/.env` 가 정본입니다.** 이력(배포 · 데이터 세대 ·
 * QA 실행)은 관제 DB(`platform/data/lab.db`)에 있고, 쓰는 것은 `lab`·`qa/run.sh` 가 부르는
 * `platform/labdb.mjs` 하나입니다. 여기는 **읽기만** 합니다. 누가 무엇을 눌렀나는 `audit.jsonl`.
 *
 * 기본은 **루프백에만 붙습니다.** 이 화면은 환경을 띄우고 내리고 로그를 읽으므로 공개하면
 * 안 됩니다. SSM 포트 포워딩으로 봅니다 — 그러면 비밀번호를 만들 일도, 흘릴 일도 없습니다.
 *   aws ssm start-session --target <instance> \
 *     --document-name AWS-StartPortForwardingSession \
 *     --parameters '{"portNumber":["7070"],"localPortNumber":["7070"]}'
 */
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import os from "node:os";
import { statfs } from "node:fs/promises";
import { appendFile, mkdir, open, readFile, stat, rename, writeFile } from "node:fs/promises";
import { statSync, createReadStream } from "node:fs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import { dirname, extname, join, resolve, sep, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { INFRA, KEEP, PERIOD_OF_SLOT, QA_S3, alignSteps, baselineRun, behind, comboCounts, comboInfra, comboRuns, ecrImages, kst, openDb, parseSpec, ulid, prunePlan, qaAbandon, qaCancelQueued, qaDispatch, qaEnqueue, qaNote, qaReap, wordsOnNoteAxis } from "./labdb.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const LAB = join(ROOT, "lab");
const ENVS = join(ROOT, "envs");
const AUDIT = join(ROOT, "audit.jsonl");
const db = openDb();

const PORT = Number(process.env.LAB_PORT ?? 7070);
const BIND = process.env.LAB_BIND ?? "127.0.0.1";
const PUBLIC_SUFFIX = process.env.LAB_DOMAIN ?? "";   // 예: lab.heymoa.app
const MAX_SLOT = 3;

// ── 들어오는 값은 전부 의심한다 ──────────────────────────────────────────────
// 셸을 아예 안 지납니다 -- `spawn` 에 배열로 넘기므로 값에 `;` 가 있어도 인자 하나입니다.
// 그래도 슬롯과 키는 여기서 한 번 더 거릅니다. 거르는 자리가 하나여야 빠뜨리지 않습니다.
/** 뜨는 순서. 화면이 이 순서로 서면 멈춘 자리가 바로 보입니다. */
/** 한 번 돌고 끝나는 것들. `exited (0)` 이 성공입니다. */
// `minio-init` 이 있었는데 **그런 서비스가 없습니다** -- MinIO 는 되돌린 안입니다(L-13).
// 없는 것을 적어 두면 다음 사람이 있다고 믿습니다.
const ONE_SHOT = ["aws-init", "ai-migrate"];
// compose 의 `profiles:` 로 가려진 것. **안 떠 있는 게 정상**입니다.
const OPTIONAL = ["web"];

// ⚠️ **여기에 없는 서비스는 순서가 안 정해집니다.** compose 에 서비스를 더하면
//    이 줄도 같이 고칩니다 -- 서비스 하나를 더하고 여기를 빠뜨린 적이 있습니다(2026-09-15).
const ORDER = ["postgres", "valkey", "ministack", "aws-init", "ai-migrate", "server", "ai", "web"];

const isSlot = (v) => /^[1-9]$/.test(String(v)) && Number(v) <= MAX_SLOT;
const isKey = (v) => /^[A-Z][A-Z0-9_]{0,63}$/.test(String(v));
const isValue = (v) => typeof v === "string" && v.length <= 512 && !/[\r\n]/.test(v);
/** 쉘 인자로 나가는 이름이라 **목록으로 막습니다.** 다만 그 목록을 **손으로 안 적습니다** —
 *  서비스 하나를 더하면서 관제의 `ORDER`·로그 탭·이 목록 **셋이 어긋났습니다**
 *  (2026-09-15). compose 가 정본이니 거기서 읽습니다.
 *
 *  YAML 파서를 들이지 않습니다([L-05](../결정사항.md#l-05) 의 의존 0) — `services:` 블록의
 *  **두 칸 들여쓴 키**만 뽑습니다. 이 파일은 우리가 쓰는 것이라 모양이 흔들리지 않습니다.
 *  못 읽으면 **빈 목록**입니다: 아무것도 못 고르게 되지, 아무거나 통과시키지 않습니다. */
function composeServices() {
  try {
    const text = readFileSync(join(ROOT, "compose.yml"), "utf8");
    const body = text.split(/^services:\s*$/m)[1] ?? "";
    const upTo = body.split(/^[a-z]/m)[0];          // 다음 최상위 키(`volumes:` 등) 앞까지
    return new Set([...upTo.matchAll(/^ {2}([a-z][a-z0-9_-]*):\s*$/gm)].map((m) => m[1]));
  } catch {
    return new Set();
  }
}
const SERVICES = composeServices();

/** compose 의 `${KEY:-기본}` — 배포 설정에서 「기본과 다른 것」을 가리는 데 씁니다. 파일이 바뀌면 다시 읽습니다. */
let composeDefaultsCache = { mtime: 0, map: {} };
function composeDefaults() {
  try {
    const mtime = statSync(join(ROOT, "compose.yml")).mtimeMs;
    if (mtime !== composeDefaultsCache.mtime) {
      const text = readFileSync(join(ROOT, "compose.yml"), "utf8");
      composeDefaultsCache = { mtime, map: Object.fromEntries([...text.matchAll(/\$\{([A-Z][A-Z0-9_]*):?-([^}]*)\}/g)].map((m) => [m[1], m[2]])) };
    }
  } catch { /* 못 읽으면 지난 것 */ }
  return composeDefaultsCache.map;
}
/** `lab up` 이 슬롯마다 계산해 넣는 키. 사람이 고른 값이 아닙니다. */
const LAB_COMPUTED = /^(LAB_ENV|PORT_\w+|LAB_ORIGIN|LAB_COOKIE_DOMAIN|AUTH_\w+_COOKIE_NAME|\w+_IMAGE|LAB_REF_\w+|LAB_PROFILES|\w+_CONTEXT|WEB_SOURCE)$/;
/** 기본과 다른 설정 키 — lab 이 계산한 키가 아니고, compose 기본이 없거나 그와 값이 다른 것. 서비스별 --env 는 전부. */
function customKeys(config) {
  if (!config) return [];
  const def = composeDefaults();
  const env = Object.entries(config.env ?? {}).filter(([k, v]) => !LAB_COMPUTED.test(k) && (!(k in def) || v !== def[k])).map(([k]) => k);
  const svc = Object.entries(config.svcEnv ?? {}).flatMap(([s, kv]) => Object.keys(kv ?? {}).map((k) => `${s}:${k}`));
  return [...env, ...svc];
}
const isService = (v) => SERVICES.has(v);

/** `lab set` 이 못 바꾸는 것들. lab 쪽에도 같은 방어가 있지만 여기서 먼저 거절합니다. */
// 🔴 **열거하지 않습니다. `lab` 과 같은 규칙을 씁니다** (`lab`: `PORT_*|LAB_ENV) die`).
//    예전에는 일곱을 적어 뒀는데 포트가 아홉으로 늘면서 `PORT_AWS`·`PORT_SONIOX` 가
//    **뚫려 있었습니다** — 화면에서 `PORT_SONIOX=12101`(옆 서비스의 포트)이 통과했습니다.
//    `lab` 이 잡아서 피해는 없었지만, **반쪽 방어가 완전한 척하는 것**이 더 나쁩니다
//    (2026-09-15). 열거는 늘어나는 것을 못 따라갑니다.
const isReserved = (k) => k === "LAB_ENV" || /^PORT_/.test(k);

// ── 감사 기록 ───────────────────────────────────────────────────────────────
// **누가**는 앞단이 알려줄 때만 압니다. 루프백으로 보면 `local` 입니다.
// 되돌릴 수 없는 일(내리기)이 여기 안 남으면 나중에 아무도 이유를 못 찾습니다.
// **자라는 것을 막습니다.** 호스트는 오래 떠 있고 기록은 append 만 합니다 --
// 회전이 없으면 파일이 한없이 커지고, 아래 `/api/audit` 이 **매 요청마다 통째로 읽어서**
// 조용히 느려집니다. 한 세대만 남깁니다(`audit.jsonl.1`) -- 랩 기록이라 영구 보관이
// 아니라 **「방금 누가 뭘 내렸나」**를 보는 것이 목적입니다.
const AUDIT_MAX = 2 * 1024 * 1024;   // 약 1만 줄

// 🔴 **못 남기면 말해야 합니다.** 예전에는 세 군데를 다 삼켰습니다 — 디스크가 차거나
//    권한이 바뀌면 **기록이 조용히 멈춥니다.** [L-08](../결정사항.md#l-08) 이 이 파일을 만든 이유가
//    「되돌릴 수 없는 일이 여기 안 남으면 나중에 아무도 이유를 못 찾는다」인데,
//    그 파일이 안 써지는 것을 아무도 모르면 목적이 통째로 사라집니다(2026-09-15).
//    쓰기는 여전히 **앱을 안 죽입니다** — 대신 화면에 답니다.
let auditErr = null;

async function audit(entry) {
  const line = JSON.stringify({ id: `act_${ulid()}`, at: new Date().toISOString(), ...entry });
  try {
    const size = await stat(AUDIT).then((s) => s.size).catch(() => 0);
    if (size + line.length > AUDIT_MAX) await rename(AUDIT, AUDIT + ".1");
    await appendFile(AUDIT, line + "\n", "utf8");
    auditErr = null;
  } catch (e) {
    auditErr = e?.code ?? String(e?.message ?? e);
  }
}

// 회전 직후에는 현재 파일이 짧습니다. 200줄을 채울 때까지만 이전 세대를 이어 붙입니다.
async function auditTail(n) {
  const parse = (raw) => raw.trim().split("\n").filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  let rows = parse(await readFile(AUDIT, "utf8").catch(() => ""));
  if (rows.length < n) {
    rows = parse(await readFile(AUDIT + ".1", "utf8").catch(() => "")).concat(rows);
  }
  // 옛 줄 정리: 할 일 없던 qa-prune, 관제 줄과 겹친 `lab` 의 `…@cli` 줄(같은 명령·인자, 3초 안).
  const same = (a, b) => a.action === b.action && JSON.stringify(a.args) === JSON.stringify(b.args)
    && Math.abs(Date.parse(a.at) - Date.parse(b.at)) < 3000;
  rows = rows.filter((r, i) => !(r.action === "qa-prune" && r.exit === 0 && r.summary === "지울 것 없음")
    && !(/@cli$/.test(r.actor ?? "") && [rows[i - 1], rows[i + 1]].some((o) => o && !/@cli$/.test(o.actor ?? "") && same(r, o))));
  return rows.slice(-n).reverse();
}
// ── 누가 들어왔나 ──────────────────────────────────────────────────────────
// 🔴 **이 화면은 버튼 하나로 남의 환경을 내립니다.** 루프백에 묶여 있는 동안에는
//    「이 노트북 앞에 앉은 사람」이 곧 신원이라 인증이 필요 없었습니다([L-07]).
//    호스트에 올려 밖에서 쓰는 순간 그 전제가 사라지는데, **사라진 것이 안 보입니다** --
//    `LAB_BIND=0.0.0.0` 한 줄이면 조용히 전원에게 열립니다.
//    그래서 **묶는 주소와 신원을 한 곳에 묶어** 둡니다. 루프백이 아니면 신원을
//    요구하고, 없으면 **한 줄도 안 돌려줍니다.** 환경 목록만으로도 어떤 PR 을 누가
//    보고 있는지가 드러납니다.
const LOOPBACK = /^(127\.|::1$|localhost$)/;
// Cloudflare Access 가 붙여 주는 헤더. 앞단을 바꾸면 이 이름만 바꿉니다.
const ID_HEADER = (process.env.LAB_IDENTITY_HEADER ?? "cf-access-authenticated-user-email").toLowerCase();
const NEEDS_ID = !LOOPBACK.test(BIND);

// 🔴 **신원이 필요할 때는 앞단이 붙이는 헤더 하나만 믿습니다** (2026-09-17).
//    예전에는 `x-forwarded-user` · `x-lab-actor` 도 받았는데, 그 둘은 **아무나 보낼 수
//    있습니다** -- `curl -H 'x-lab-actor: 아무개'` 한 줄로 403 이 200 이 됐습니다.
//    Cloudflare Access 가 앞에서 막고 있어 밖에서는 못 쓰지만, 앞단을 한 번 우회하면
//    관제 전체(up·down·set·logs)가 열립니다. 겹을 하나 잃고 있었습니다.
//    루프백일 때만 그 둘을 봅니다 -- 거기서는 애초에 신원을 안 따집니다.
const actorOf = (req) =>
  (NEEDS_ID
    ? req.headers[ID_HEADER]
    : req.headers[ID_HEADER] ?? req.headers["x-forwarded-user"] ?? req.headers["x-lab-actor"]
  ) ?? "local";

// ── lab 을 부른다 ───────────────────────────────────────────────────────────
const jobs = new Map();   // id -> { args, lines[], done, code, listeners:Set }

// 🔴 **한 환경에 한 작업.** 잠금이 없었더니 `up` 둘과 `restart` 둘을 동시에 던졌을 때
//    서로 밟아서 **컨테이너가 중복으로 생기고** server 가 `created` 에서 멈췄습니다
//    (2026-09-15 실측: 11개짜리 환경이 14개로, 4/14 실행). 화면에서 버튼을 두 번
//    누르기만 해도 납니다. 도커가 정본이라도 **같은 것을 둘이 고치면 정본이 흔들립니다.**
//    환경을 안 가리는 작업(`ls` 등)은 여기 안 옵니다 -- 슬롯이 없으면 안 잠급니다.
const busySlot = new Map();   // slot -> jobId

const LAB_SELF_AUDIT = new Set(["up", "down", "restart", "reset", "set", "unset", "knobs", "proxy"]);

function runLab(args, meta = {}) {
  const id = randomUUID().slice(0, 8);
  const job = { id, args, at: Date.now(), lines: [], done: false, code: null, listeners: new Set(), ...meta };
  jobs.set(id, job);

  if (meta.slot !== undefined) busySlot.set(String(meta.slot), id);
  // QA 는 `lab` 이 아니라 `bash -c` 를 부릅니다(`meta.cmd`). 취소가 자식까지 죽이도록
  // 그때만 프로세스 그룹을 따로 세웁니다(`detached`) -- `kill(-pid)` 가 그 그룹을 칩니다.
  const child = spawn(meta.cmd ?? LAB, meta.cmdArgs ?? args,
    // 실행자는 `lab`·`run.sh` 가 LAB_ACTOR 로 받아 배포·QA 기록에 남깁니다(없으면 $USER).
    { cwd: ROOT, env: { ...process.env, NO_COLOR: "1", LAB_ACTOR: meta.actor ?? "local", ...meta.env }, detached: !!meta.detached });
  job.child = child;
  const push = (chunk, stream) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line) continue;
      const row = { stream, text: line };
      job.lines.push(row);
      // 무한정 쌓으면 긴 빌드 하나가 메모리를 먹습니다. 최근 것만 들고 있습니다.
      if (job.lines.length > 2000) job.lines.splice(0, job.lines.length - 2000);
      for (const send of job.listeners) send("line", row);
    }
  };
  child.stdout.on("data", (c) => push(c, "out"));
  child.stderr.on("data", (c) => push(c, "err"));
  child.on("close", async (code, signal) => {
    // 신호로 죽으면 code 가 null 입니다. 기록에 「실패 null」이 남지 않게 셸 관례대로 셉니다.
    if (code === null) code = 128 + (os.constants.signals[signal] ?? 0);
    const extra = (await meta.onClose?.(job).catch(() => null)) ?? {};
    job.done = true;
    if (meta.slot !== undefined && busySlot.get(String(meta.slot)) === id) busySlot.delete(String(meta.slot));
    job.code = code;
    for (const send of job.listeners) send("done", { code });
    // `lab` 이 스스로 남기는 명령(LAB_ACTOR 로 실행자까지)은 여기서 또 쓰지 않습니다 — 활동에 두 줄씩 찍혔습니다.
    if (meta.cmd || !LAB_SELF_AUDIT.has(args[0]))
      await audit({ actor: meta.actor ?? "local", action: args[0], args: args.slice(1), exit: code, ...extra });
  });

  // 오래된 job 을 흘려보냅니다. 창을 닫아도 기록은 audit.jsonl 에 남습니다.
  setTimeout(() => jobs.delete(id), 30 * 60_000).unref?.();
  return job;
}

/** 결과를 기다려야 하는 조회용. 출력이 작을 때만 씁니다. */
function labOut(args) {
  return new Promise((resolve) => {
    const child = spawn(LAB, args, { cwd: ROOT, env: { ...process.env, NO_COLOR: "1" } });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    child.on("close", (code) => resolve({ code, out }));
  });
}

// ── 무엇을 띄울 수 있나 ─────────────────────────────────────────────────────
// 🔴 **이 화면의 진짜 일은 「조합을 골라 띄우는 것」입니다.** 그러려면 고를 것이
//    무엇인지 알아야 합니다 — 저장소의 브랜치와, 그중 ECR 에 이미지가 있는 것.
//    ECR 에 있으면 **빌드 없이 1~2분**, 없으면 **구워야 해서 몇 분**입니다.
//    그 차이를 화면이 말해 주지 않으면 사람이 매번 기다려 보고 나서 압니다.
function sh(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { ...opts, env: { ...process.env, NO_COLOR: "1" } });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.on("close", (code) => resolve(code === 0 ? out : ""));
    child.on("error", () => resolve(""));
  });
}

const REPOS = { server: "heymoa-server", ai: "heymoa-ai", web: "heymoa-web" };
/** 호스트 한 대의 형편. 🔴 **못 읽은 값을 0 으로 내지 않습니다** -- 화면이
 *  「하나도 안 찼습니다」라고 말하게 됩니다. 못 읽으면 그 칸만 0 이 아니라 total 0 이라
 *  막대가 아예 안 그려집니다. */
async function hostInfo() {
  const mi = await readFile("/proc/meminfo", "utf8").catch(() => "");
  const mib = (k) => {
    const m = new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(mi);
    return m ? Math.round(Number(m[1]) / 1024) : 0;
  };
  let disk = { total: 0, used: 0 };
  try {
    const st = await statfs("/");
    const to = (n) => Math.round((Number(n) * Number(st.bsize)) / 1048576);
    disk = { total: to(st.blocks), used: to(st.blocks - st.bfree) };
  } catch { /* 못 재면 0 -- 위 주석 그대로 막대가 안 그려집니다 */ }
  const total = mib("MemTotal"), avail = mib("MemAvailable");
  const swapT = mib("SwapTotal"), swapF = mib("SwapFree");
  return {
    mem: { total, available: avail, used: Math.max(0, total - avail) },
    swap: { total: swapT, used: Math.max(0, swapT - swapF) },
    disk,
    load: os.loadavg().map((n) => Math.round(n * 100) / 100),
    cpus: os.cpus().length,
    bootedAt: new Date(Date.now() - os.uptime() * 1000).toISOString(),
    // qa/runs 에서 지울 수 있는 것(S3 확인 전 추정). labdb qa-prune 이 하루 한 번 S3 와 맞춰 보고 지웁니다.
    qaReclaim: { mib: Math.round(qaReclaim().bytes / 1048576), runs: reclaim.runs, keep: KEEP },
  };
}

async function refs() {
  const { tags, order } = await ecrImages();
  const out = {};
  for (const [svc, repo] of Object.entries(REPOS)) {
    const dir = join(ROOT, "..", repo);
    if (!existsSync(join(dir, ".git"))) { out[svc] = { error: `${repo} 가 없습니다`, branches: [] }; continue; }
    const raw = await sh("git", ["-C", dir, "for-each-ref", "--sort=-committerdate", "--count=20",
      "--format=%(refname:short)\t%(objectname)\t%(committerdate:iso-strict)", "refs/remotes/origin"]);
    const branches = raw.split("\n").filter(Boolean).map((line) => {
      const [name, sha, when] = line.split("\t");
      return {
        name: name.replace(/^origin\//, ""),
        sha,
        when: kst(when),
        // 🔴 **「이미지가 있다」와 「볼 권한이 있다」는 다릅니다.** 목록을 못 받았으면
        //    `null` 로 둡니다 — 없다고 말하지 않습니다([L-133]).
        ecr: svc === "web" ? null : (tags[svc] ? tags[svc].has(sha) : null),
      };
    }).filter((b) => b.name !== "HEAD");
    // 🔵 **브랜치 이름으로만 고르면 「어제 dev」로 못 돌아갑니다.**
    //    ECR 태그는 대부분 dev 의 지난 커밋입니다(실측: server 21개 중 18개).
    //    그 중 브랜치 팁이 아닌 것을 최근 것부터 다섯. **SHA 만 늘어놓으면 못 고릅니다** --
    //    커밋 제목과 날짜를 같이 냅니다.
    const past = [];
    for (const { sha, at } of (order[svc] ?? []).slice(0, 5)) {
      const subject = (await sh("git", ["-C", dir, "log", "-1", "--format=%s", sha])).trim();
      past.push({ sha, subject, when: kst(at) });
    }
    out[svc] = { branches, past };
  }
  return out;
}

// ── 지금 상태 ───────────────────────────────────────────────────────────────
// 도커에게 묻습니다. 우리가 기억한 것을 돌려주면 실제와 갈라집니다.
function dockerJson(args) {
  return new Promise((resolve) => {
    const child = spawn("docker", args);
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.on("close", () => {
      const rows = [];
      for (const line of out.split("\n")) {
        if (!line.trim()) continue;
        try { rows.push(JSON.parse(line)); } catch { /* 형식이 바뀌면 조용히 건너뛴다 */ }
      }
      resolve(rows);
    });
    child.on("error", () => resolve([]));
  });
}

/**
 * **컨테이너가 healthy 인 것과 앱이 답하는 것은 다릅니다.**
 *
 * 도커의 healthy 는 컨테이너 **안에서** 부른 결과입니다. 밖에서 못 닿는 경우가 따로 있어요 —
 * 포트 매핑이 틀렸거나, 앞단이 엉뚱한 포트를 보거나, 기동은 끝났는데 포트가 아직 안 열렸거나.
 * 그래서 관제는 **밖에서 한 번 더** 찔러 봅니다. 사람이 브라우저로 여는 길과 같은 길입니다.
 */
function probe(port, path, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const started = Date.now();
    const req = httpRequest(
      { host: "127.0.0.1", port, path, method: "GET", timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode, ms: Date.now() - started });
      },
    );
    // `error` 와 `timeout` 을 둘 다 답니다. timeout 만 달면 연결 거부가 영원히 안 끝납니다.
    req.on("timeout", () => { req.destroy(); resolve({ ok: false, status: null, ms: timeoutMs, why: "응답 없음" }); });
    req.on("error", (e) => resolve({ ok: false, status: null, ms: Date.now() - started, why: e.code ?? "붙지 못함" }));
    req.end();
  });
}

function readEnvFile(slot) {
  const f = join(ENVS, `env-${String(slot).padStart(3, "0")}`, ".env");
  if (!existsSync(f)) return null;
  const knobs = {}, ports = {};
  for (const line of readFileSync(f, "utf8").split("\n")) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (!m) continue;
    if (m[1].startsWith("PORT_")) ports[m[1].slice(5).toLowerCase()] = Number(m[2]);
    else if (m[1] !== "LAB_ENV") knobs[m[1]] = m[2];
  }
  return { ports, knobs };
}

/** `./lab set N svc:KEY=VAL` 이 쓴 저장소별 환경변수. 없으면 빈 객체입니다. */
function readCustom(n) {
  const dir = join(ENVS, `env-${String(n).padStart(3, "0")}`);
  const out = {};
  for (const svc of ["server", "ai", "web"]) {
    const f = join(dir, `${svc}.env`);
    if (!existsSync(f)) continue;
    const kv = {};
    for (const line of readFileSync(f, "utf8").split("\n")) {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
      if (m) kv[m[1]] = m[2];
    }
    if (Object.keys(kv).length) out[svc] = kv;
  }
  return out;
}

/** `.env` 가 컨테이너보다 새것인가. 못 재면 `false` -- **모르면 경고하지 않습니다.**
 *  거짓 경고는 진짜 경고를 안 보게 만듭니다.
 *
 *  🔴 **이것이 아는 것은 시각뿐입니다.** 「값이 다르다」가 아니라 「파일이 더 새것이다」입니다.
 *     노브를 바꿨다 **되돌리면** 파일은 새것인데 도는 값은 같습니다 -- compose 가
 *     「바뀐 게 없다」며 재생성을 안 하니까요(2026-09-15 실측).
 *     그래서 화면 문구도 **시각만** 말합니다. 아는 것보다 세게 말하지 않습니다.
 *
 *     값까지 대조하려면 compose 변수(`SONIOX_ENDPOINT`)와 컨테이너 변수(`TRANSCRIPTION_SONIOX_ENDPOINT`) 사이의
 *     **이름 대응**이 있어야 합니다 -- 그건 `compose.yml` 만 압니다. 필요해지면 그때. */
function staleKnobs(slot, services) {
  const f = join(ENVS, `env-${String(slot).padStart(3, "0")}`, ".env");
  let envAt;
  try { envAt = statSync(f).mtimeMs; } catch { return false; }
  // `2026-09-15 03:58:39 +0900 KST` -- 끝의 이름표를 떼야 Date 가 받습니다.
  const times = services
    .map((s) => Date.parse(String(s.createdAt ?? "").replace(/\s+[A-Z]{2,5}$/, "")))
    .filter((t) => Number.isFinite(t));
  if (!times.length) return false;
  // ⚠️ **도커는 초 단위, 파일은 밀리초 단위입니다.** 같은 초에 일어나면
  //    `04:02:16.124 > 04:02:16.000` 이라 **영원히 「안 실림」**이 됩니다 --
  //    첫 판이 그랬고, 재기동해도 경고가 안 사라졌습니다(2026-09-15).
  //    거짓 경고는 진짜 경고를 안 보게 만듭니다. 1초를 봐줍니다.
  return envAt > Math.max(...times) + 1000;
}

//: 컨테이너가 **언제부터 떠 있나**. `docker ps` 의 `Status` 는 「Up 25 minutes」라
//  사람이 읽는 말이지 시각이 아닙니다 -- 화면에서 초 단위로 세려면 실제 시각이 필요합니다.
//  🔴 컨테이너마다 `inspect` 를 부르면 폴링마다 열 번입니다. **한 번에 다 묻습니다.**
async function startedAt(ids) {
  if (!ids.length) return new Map();
  const out = await new Promise((resolve) => {
    const child = spawn("docker", ["inspect", "--format", "{{.Id}} {{.State.StartedAt}}", ...ids]);
    let buf = "";
    child.stdout.on("data", (c) => (buf += c));
    child.on("close", () => resolve(buf));
    child.on("error", () => resolve(""));
  });
  return new Map(out.split("\n").filter(Boolean).map((l) => {
    const [id, at] = l.split(" ");
    return [id, at];
  }));
}

async function snapshot() {
  const ps = await dockerJson(["ps", "-a", "--format", "{{json .}}"]);
  const stats = await dockerJson(["stats", "--no-stream", "--format", "{{json .}}"]);
  const memByName = new Map(stats.map((s) => [s.Name, s.MemUsage]));
  const startedById = await startedAt(ps.map((c) => c.ID).filter(Boolean));

  const slots = [];
  for (let n = 1; n <= MAX_SLOT; n++) {
    const dir = join(ENVS, `env-${String(n).padStart(3, "0")}`);
    if (!existsSync(dir)) continue;
    const project = `heymoa-env-${String(n).padStart(3, "0")}`;
    const file = readEnvFile(n);
    const services = ps
      .filter((c) => (c.Labels ?? "").includes(`com.docker.compose.project=${project}`))
      .map((c) => ({
        name: (c.Labels ?? "").match(/com\.docker\.compose\.service=([^,]+)/)?.[1] ?? c.Names,
        state: c.State,
        status: c.Status,
        createdAt: c.CreatedAt ?? null,
        health: /\((healthy|unhealthy|starting)\)/.exec(c.Status ?? "")?.[1] ?? null,
        // **한 번 돌고 끝나는 것들입니다.** 0 으로 끝난 것이 정상인데 `exited` 만 보면
        // 실패로 읽힙니다 — 화면이 멀쩡한 환경을 「멈춤」이라고 말하게 됩니다.
        oneShot: ONE_SHOT.includes((c.Labels ?? "").match(/com\.docker\.compose\.service=([^,]+)/)?.[1] ?? ""),
        optional: OPTIONAL.includes((c.Labels ?? "").match(/com\.docker\.compose\.service=([^,]+)/)?.[1] ?? ""),
        exitCode: /Exited \((\d+)\)/.exec(c.Status ?? "")?.[1] ?? null,
        // 🔴 **도는 이미지가 정본입니다.** `.env` 에 적힌 것은 의도일 뿐이라
        //    `lab up` 이 중간에 실패하면 둘이 갈라집니다.
        image: c.Image ?? null,
        mem: memByName.get(c.Names) ?? null,
        // 🔴 **`docker ps` 의 ID 는 짧고 `inspect` 의 Id 는 깁니다.** 그대로 맞추면
        //    하나도 안 걸립니다 -- 앞에서부터 같은지로 봅니다.
        startedAt: [...startedById].find(([id]) => id.startsWith(c.ID))?.[1] ?? null,
      }))
      // 다시 띄우는 동안에는 한 서비스의 컨테이너가 **둘** 보입니다 — 내려가는 옛 것과
      // 올라오는 새 것. 그대로 내보내면 화면에 `server` 가 두 줄로 뜨고, 고르면 둘 다
      // 파래집니다(이름으로 고르니까). 새 것만 남깁니다.
      // (둘 다 죽어 있을 수도 있어서 "도는 것"으로 고르면 한 줄도 안 남습니다 —
      //  만들어진 시각으로 고릅니다. 빈손이 되는 갈래가 없습니다.)
      .filter((c, _i, all) => !all.some((o) => o.name === c.name
        && String(o.createdAt) > String(c.createdAt)))
      // **의존 순서로 세웁니다.** 가나다순이면 `ai` 가 맨 위에 오는데, 실제로는 제일
      // 마지막에 뜹니다 — 뜨는 순서대로 보여야 "어디서 멈췄나"가 눈에 들어옵니다.
      .sort((a, b) => (ORDER.indexOf(a.name) + 99) % 99 - (ORDER.indexOf(b.name) + 99) % 99);

    // 밖에서 실제로 닿는지. 컨테이너가 돌 때만 찔러 봅니다 — 내려간 환경을 찌르면
    // 매 폴링마다 1.5초씩 기다리게 됩니다.
    const anyRunning = services.some((x) => x.state === "running");
    const reach = anyRunning && file?.ports
      ? {
          // 🔴 `ports.server` 가 아니라 `ports.actuator` 입니다 -- dev·prod 는 actuator 를
          //    8081 로 뗍니다(APP-640). 앱 포트로 치면 멀쩡한 환경이 영원히 401 입니다.
          //    `doctor` 는 같은 날 고쳤는데 여기 같은 줄을 안 봤습니다.
          server: await probe(file.ports.actuator, "/actuator/health"),
          ai: await probe(file.ports.ai, "/health"),
        }
      : null;

    const dep = db.prepare(`SELECT d.id, d.action, d.status, d.actor, d.act_server, d.act_ai, d.act_web, d.note, d.started_at, d.period,
        s.data_gen_id FROM slots s LEFT JOIN deployments d ON d.id = s.deployment_id WHERE s.slot = ?`).get(n);
    slots.push({
      slot: n,
      reach,
      // 지금 도는 것의 배포(dep_…)와 데이터 세대. 이름(env-00N)은 같아도 이 둘이 바뀝니다.
      deployment: dep?.id ? dep : null,
      dataGen: dep?.data_gen_id ?? null,
      name: `env-${String(n).padStart(3, "0")}`,
      host: PUBLIC_SUFFIX ? `env-${String(n).padStart(3, "0")}.${PUBLIC_SUFFIX}` : null,
      ports: file?.ports ?? {},
      knobs: file?.knobs ?? {},
      // 🔵 **띄울 때 준 저장소별 환경변수.** 넣기만 하고 나중에 볼 데가 없으면
      //    「무엇으로 띄웠더라」를 컨테이너를 뒤져서 알아내야 합니다.
      custom: readCustom(n),
      // 🔴 **노브 칸은 「적은 것」입니다. 「도는 것」이 아닙니다.**
      //    바꾸고 다시 안 띄우면 화면은 새 값을, 컨테이너는 옛 값을 들고 있습니다 --
      //    2026-09-15 실측: 화면 `failed` · 컨테이너 `succeeded`, **아무 표시도 없었습니다.**
      //    값마다 대조하려면 컨테이너를 다 뒤져야 해서(4초마다) 대신 **시각**을 봅니다:
      //    `.env` 가 컨테이너 생성보다 새것이면 아직 안 실린 것입니다.
      //    `restart` 가 컨테이너를 재생성하므로 그때 갱신됩니다.
      stale: staleKnobs(n, services),
      behind: await envBehind(n, dep),
      services,
      running: services.filter((s) => s.state === "running").length,
      total: services.length,
    });
  }

  const sets = existsSync(join(ROOT, "sets"))
    ? readdirSync(join(ROOT, "sets")).filter((f) => f.endsWith(".env")).map((f) => f.slice(0, -4))
    : [];
  return { slots, sets, maxSlot: MAX_SLOT, domain: PUBLIC_SUFFIX || null, auditErr };
}

/** 도는 SHA 가 dev 최신보다 몇 뒤인가(labdb behind 를 fetch 없이). 배포마다 60초 담아 둡니다 — 상태는 4초마다 읽힙니다. 모르면 null. */
const behindCache = new Map();
async function envBehind(slot, dep) {
  const none = { server: null, ai: null, web: null };
  if (!dep?.id) return none;
  const hit = behindCache.get(dep.id);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  let v = none;
  try {
    const b = await behind(db, slot, dep, null, { fetch: false });
    v = { server: b.server?.dev ?? null, ai: b.ai?.dev ?? null, web: b.web?.dev ?? null };
  } catch { /* 모름 */ }
  behindCache.set(dep.id, { at: Date.now(), v });
  return v;
}

// ── QA ──────────────────────────────────────────────────────────────────────
// 실행 기록의 정본은 관제 DB(`platform/labdb.mjs`)입니다 — `qa/run.sh` 가 시작할 때 running 으로 넣고 끝에 채웁니다.
// 파일(영상·보고서)은 여전히 `qa/runs/<RUN ID>/` 에 있고 여기는 읽어서 냅니다. 실행은 `qa/seed.sh`·`qa/run.sh` 를 그대로 부릅니다.
// 🔴 **동시에 QA_MAX 개(기본 1).** 실행 하나가 진짜 업체를 약 10분 부르고 2코어를 다 씁니다.
//    「실행」은 대기열에 넣는 것이고, 앞 것이 끝나면 pumpQueue 가 다음 것을 띄웁니다. 같은 환경은 한 번에 하나.
const QA_DIR = join(ROOT, "qa");
const RUNS = join(QA_DIR, "runs");
const QA_MAX = Math.max(1, Number(process.env.LAB_QA_MAX ?? 1) || 1);
const qaJobs = new Map();   // jobId -> job (관제가 띄운 seed·run)

/** 고를 수 있는 조합. `qa/run.sh --list` 가 있으면 그것이 정본(`이름 설명  [스펙…]` 한 줄씩),
 *  없으면 `qa/tests/*.spec.ts` 를 하나씩. **이 목록 밖의 값은 실행 인자로 못 나갑니다.** */
async function qaCombos() {
  const listed = (await sh(join(QA_DIR, "run.sh"), ["--list"], { cwd: QA_DIR, timeout: 10_000 }))
    .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const m = /^(\S+)\s+(.*?)\s+\[([^\]]*)\](.*)$/.exec(l);
      const [name, text, specs, rest] = m ? m.slice(1) : [l.split(/\s+/)[0], l.split(/\s+/).slice(1).join(" "), "", ""];
      const [label, desc] = /^(.+?) — (.*)$/.exec(text)?.slice(1) ?? [name, text];
      return { name, label, desc, specs: specs.split(/\s+/).filter(Boolean), needsSet: /--from (\S+)/.exec(rest)?.[1] ?? null, args: [name] };
    })
    .filter((c) => /^[\w.\/-]{1,80}$/.test(c.name));
  if (listed.length) return { source: "list", combos: listed };
  const specs = await readdir(join(QA_DIR, "tests")).catch(() => []);
  const combos = specs.filter((f) => f.endsWith(".spec.ts")).sort()
    .map((f) => ({ name: `tests/${f}`, label: `tests/${f}`, desc: "", specs: [`tests/${f}`], needsSet: null, args: [`tests/${f}`] }));
  return { source: "specs", combos };
}

async function transcriptRule() {
  const src = await readFile(join(QA_DIR, "transcript_check.py"), "utf8").catch(() => "");
  const v = (k) => Number(new RegExp(`^${k}\\s*=\\s*([\\d.]+)`, "m").exec(src)?.[1]);
  const parts = [];
  if (v("MIN_HEARD_SHARE")) parts.push(`들은 줄 ≥ ${Math.round(v("MIN_HEARD_SHARE") * 100)}%`);
  if (v("MIN_MEAN")) parts.push(`평균 닮음 ≥ ${v("MIN_MEAN")}`);
  if (v("MAX_MISASSIGNED_SHARE")) parts.push(`화자 틀린 줄 ≤ ${Math.round(v("MAX_MISASSIGNED_SHARE") * 100)}%`);
  parts.push("두 목소리가 다른 화자");
  return parts.join(" · ");
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
/** `slot` 을 주면 이력·마지막 결과가 그 환경의 지금 기간만입니다(다시 띄우면 비어서 시작). 예상 시간은 기록이 아니라 예측이라 전체에서.
 */
async function qaCatalog(slot = null) {
  const { source, combos } = await qaCombos();
  const specCache = new Map();
  const spec = async (p) => {
    if (!specCache.has(p)) specCache.set(p, parseSpec(await readFile(join(QA_DIR, p), "utf8").catch(() => ""), p));
    return specCache.get(p);
  };
  const rule = await transcriptRule();
  const out = [];
  for (const c of combos) {
    const parsed = await Promise.all(c.specs.map(spec));
    const post = [];
    if (parsed.some((p) => p.db)) post.push({ name: "db", title: "DB 판정 — check.sh", kind: "gate", detail: "노트마다 DB 판정(db-*) — 하나라도 fail 이면 실행 실패" });
    if (parsed.some((p) => p.transcript)) post.push({ name: "transcript", title: "전사 대조 — 원고와 실시간 전사", kind: "gate", detail: rule });
    const rows = comboRuns(db, c.name, { slot });
    const lastRow = rows[0];
    const walls = comboRuns(db, c.name, { limit: 5 }).filter((r) => r.ended_at).map((r) => Date.parse(r.ended_at) - Date.parse(r.started_at));
    const history = rows.map((r) => ({ id: r.id, state: r.status, flaky: r.flaky ?? 0, slot: r.slot, deploymentId: r.deployment_id, period: r.period,
      wallMs: r.ended_at ? Date.parse(r.ended_at) - Date.parse(r.started_at) : null }));
    out.push({
      name: c.name, label: c.label, desc: c.desc, specs: c.specs, needsSet: c.needsSet, history,
      tests: parsed.flatMap((p) => p.tests), post,
      estimateMs: walls.length ? Math.round(median(walls)) : null, samples: walls.length, infra: comboInfra(db, c.name, { slot }), counts: comboCounts(db, c.name, { slot }),
      last: lastRow ? {
        id: lastRow.id, at: lastRow.started_at, status: lastRow.status,
        wallMs: lastRow.ended_at ? Date.parse(lastRow.ended_at) - Date.parse(lastRow.started_at) : null,
        // 흐름도는 스펙의 id 로 찾습니다. id 가 붙기 전 실행은 제목으로 맞춥니다(alignSteps).
        steps: alignSteps(parsed.flatMap((p) => p.tests).flatMap((t) => [{ test: t.title, idx: -1, title: t.title, step_id: t.id },
          ...t.steps.map((s, idx) => ({ test: t.title, idx, title: s.title, step_id: s.id }))]),
          db.prepare("SELECT test, idx, step_id, title, status, ms FROM qa_steps WHERE run_id = ? ORDER BY test, idx").all(lastRow.id)).baseline,
        checks: db.prepare("SELECT name, verdict, summary FROM qa_checks WHERE run_id = ?").all(lastRow.id)
          .map((k) => ({ ...k, summary: k.summary ? JSON.parse(k.summary) : null })),
      } : null,
    });
  }
  return { source, combos: out };
}

// ── 실행 목록 (DB) ───────────────────────────────────────────────────────────
/** 그 pid 가 아직 run.sh 인가. 관제가 띄운 것(`bash -c … exec qa/run.sh`)도 터미널 것도 같은 모양입니다. */
function alive(pid) {
  if (!pid) return false;
  if (!existsSync("/proc")) { try { process.kill(pid, 0); return true; } catch { return false; } }
  try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("run.sh"); } catch { return false; }
}
/** running 으로 남았는데 프로세스가 없으면 끊긴 것입니다. 읽는 쪽에서만 가르고 DB 는 안 고칩니다. */
const deadRuns = () => JSON.stringify(db.prepare("SELECT id, pid FROM qa_runs WHERE status IN ('running','starting')").all()
  .filter((r) => !alive(r.pid)).map((r) => r.id));
const RUN_SELECT = `
  SELECT r.*, CASE WHEN r.status IN ('running','starting') AND r.id IN (SELECT value FROM json_each(:dead)) THEN 'cut' ELSE r.status END AS state,
    d.act_server, d.act_ai, d.act_web, d.status AS dep_status,
    -- 기간은 배포로 묶입니다. 배포 전에 멈춘 것(대기·seed·취소)은 지금 기간이 열린 뒤에 넣었으면 지금 기간입니다.
    coalesce(d.period, CASE WHEN r.started_at >= cp.started_at THEN cur.period END) AS period,
    coalesce(d.period, CASE WHEN r.started_at >= cp.started_at THEN cur.period END) IS cur.period AND cur.period IS NOT NULL AS current_period,
    (SELECT verdict FROM qa_checks c WHERE c.run_id = r.id AND c.name LIKE 'transcript%'
      ORDER BY CASE verdict WHEN 'fail' THEN 0 WHEN 'pass' THEN 1 ELSE 2 END LIMIT 1) AS transcript,
    (SELECT verdict FROM qa_checks c WHERE c.run_id = r.id AND c.name = 'chat-assignee') AS chat,
    (SELECT json_array_length(summary, '$.items') FROM qa_checks c WHERE c.run_id = r.id AND c.name = 'observations') AS observations,
    (SELECT title FROM qa_steps s WHERE s.run_id = r.id AND s.status NOT IN ('passed','skipped') ORDER BY s.idx < 0, s.rowid LIMIT 1) AS failed_step,
    ${INFRA} AS infra,
    CASE WHEN json_valid(r.digest) THEN json_extract(r.digest, '$.sure') END AS dg_sure,
    CASE WHEN json_valid(r.digest) THEN json_extract(r.digest, '$.ref') END AS dg_ref,
    CASE WHEN json_valid(r.digest) THEN json_extract(r.digest, '$.groups[0].line') END AS dg_line,
    CASE WHEN json_valid(r.digest) THEN json_extract(r.digest, '$.tags') END AS dg_tags,
    CASE WHEN json_valid(r.digest) THEN json_extract(r.digest, '$.usage') END AS dg_usage
  FROM qa_runs r LEFT JOIN deployments d ON d.id = r.deployment_id
    LEFT JOIN slots sl ON sl.slot = r.slot LEFT JOIN deployments cur ON cur.id = sl.deployment_id
    LEFT JOIN deployments cp ON cp.id = cur.period`;
const toRun = (r) => ({
  id: r.id, at: r.started_at, endedAt: r.ended_at, slot: r.slot, specs: JSON.parse(r.specs || "[]"),
  combo: r.combo, actor: r.actor, source: r.source, state: r.state, exit: r.exit_code,
  passed: r.passed, failed: r.failed, flaky: r.flaky, skipped: r.skipped, ms: r.ms,
  wallMs: r.ended_at ? Date.parse(r.ended_at) - Date.parse(r.started_at) : null,
  deploymentId: r.deployment_id, dataGenId: r.data_gen_id, depStatus: r.dep_status, note: r.note, prunedAt: r.pruned_at,
  sha: { server: r.act_server, ai: r.act_ai, web: r.act_web }, transcript: r.transcript, chat: r.chat,
  failedStep: r.failed_step, observations: r.observations || null, period: r.period, currentPeriod: !!r.current_period,
  cause: r.cause ?? null, sure: r.dg_sure ?? null, ref: r.dg_ref ?? null, line: r.dg_line ?? null,
  tags: parseJson(r.dg_tags) ?? [], infra: !!r.infra,
  cost: parseJson(r.dg_usage) ?? null,
});

const QA_PAGE = 25, QA_PAGE_MAX = 100, QA_STATES = ["pass", "fail", "running", "starting", "cut", "cancelled"];
/** 최신순 `page` 쪽(1부터). **범위 밖 page 는 마지막 쪽으로 맞춥니다** -- 응답의 `page` 가 실제 쪽입니다. */
function qaPage({ page, limit, state, combo, actor, cause, slot, current }) {
  const p = { dead: deadRuns(), state, combo, actor, cause, slot, current };
  // 대기 중인 것은 기록이 아니라 대기열(`queue`)로 냅니다. 범위(환경·기간) 안에서 결과·조합·실행자로 거릅니다.
  const scope = "WHERE state != 'queued' AND (:slot = 0 OR slot = :slot) AND (:current = 0 OR current_period = 1)";
  const where = `${scope} AND (:state = '' OR state = :state) AND (:combo = '' OR combo = :combo) AND (:actor = '' OR actor = :actor) AND (:cause = '' OR cause = :cause)`;
  const matched = db.prepare(`SELECT count(*) AS n FROM (${RUN_SELECT}) ${where}`).get(p).n;
  const pages = Math.max(1, Math.ceil(matched / limit));
  page = Math.min(page, pages);
  const runs = db.prepare(`SELECT * FROM (${RUN_SELECT}) ${where} ORDER BY started_at DESC LIMIT :limit OFFSET :off`)
    .all({ ...p, limit, off: (page - 1) * limit }).map(toRun);
  return {
    runs, page, pages, matched, total: db.prepare(`SELECT count(*) AS n FROM (${RUN_SELECT}) ${scope}`).get({ dead: p.dead, slot, current }).n,
    actors: db.prepare("SELECT DISTINCT actor FROM qa_runs WHERE actor IS NOT NULL ORDER BY actor").all().map((r) => r.actor),
  };
}

/** 지금 도는 QA 들(starting = seed 중). 터미널에서 돌린 것도 DB 에 있으니 보입니다. 관제가 띄운 것만 jobId(취소·출력)가 있습니다. */
function qaRunning() {
  return db.prepare("SELECT * FROM qa_runs WHERE status IN ('running','starting') ORDER BY started_at").all()
    .filter((r) => alive(r.pid)).map((r) => {
      const job = [...qaJobs.values()].find((j) => !j.done && j.child.pid === r.pid);
      return { id: r.id, jobId: job?.id ?? null, actor: r.actor, slot: r.slot, combo: r.combo ?? JSON.parse(r.specs).join(" "),
        at: Date.parse(r.started_at), runId: r.status === "running" ? r.id : null, state: r.status, source: r.source,
        deploymentId: r.deployment_id };
    });
}
const qaQueue = () => db.prepare("SELECT id, slot, combo, actor, source, queued_at FROM qa_runs WHERE status = 'queued' ORDER BY queued_at").all()
  .map((r, i) => ({ ...r, position: i + 1 }));
const qaRunId = (job) => job.runId ??= db.prepare("SELECT id FROM qa_runs WHERE pid = ? AND status NOT IN ('queued','starting') ORDER BY started_at DESC LIMIT 1")
  .get(job.child.pid)?.id ?? null;

/** 대기열에서 다음 것을 띄웁니다. 동시 QA_MAX 개, 같은 환경은 하나(그 환경에 lab 작업이 돌아도 기다림).
 *  부르는 곳: 넣을 때 · 끝날 때 · 5초마다(터미널 실행이 끝났거나 CLI 로 넣었을 때) · 시작할 때. */
let pumping = false;
async function pumpQueue() {
  if (pumping) return;
  pumping = true;
  try {
    qaReap(db, alive);
    const active = db.prepare("SELECT slot FROM qa_runs WHERE status IN ('running','starting')").all();
    const busy = new Set(active.map((r) => r.slot));
    let n = active.length;
    for (const q of db.prepare("SELECT * FROM qa_runs WHERE status = 'queued' ORDER BY queued_at").all()) {
      if (n >= QA_MAX) break;
      if (busy.has(q.slot)) continue;
      // run.sh 는 qa-finish(상태를 pass·fail 로) 뒤에도 보고서·S3·prune 동안 env 잠금을 쥡니다. 잠금이 풀려야 빈 것입니다.
      if (spawnSync("flock", ["-n", join(RUNS, `.lock-env-${String(q.slot).padStart(3, "0")}`), "true"]).status === 1) continue;
      const holder = busySlot.get(String(q.slot));
      if (holder && !jobs.get(holder)?.done) continue;
      if (!existsSync(join(ENVS, `env-${String(q.slot).padStart(3, "0")}`, ".env"))) { qaAbandon(db, q.id, `env-00${q.slot} 없음`); continue; }
      const combo = (await qaCombos()).combos.find((c) => c.name === q.combo);
      if (!combo) { qaAbandon(db, q.id, `조합 없음 · ${q.combo}`); continue; }
      // 셸을 지나지만 **값은 인자로만** 갑니다(`$1`·`$@`). 조합은 위 목록에서 왔습니다.
      const job = runLab(["qa", String(q.slot), combo.name], {
        actor: q.actor ?? "local", slot: q.slot, combo: combo.name, detached: true, cmd: "bash",
        env: { QA_SOURCE: q.source ?? "ui", QA_QUEUE_ID: q.id },
        // seed 는 run.sh 가 qa-start 뒤에 돌립니다(pf:seed) — 여기서 먼저 돌리면 seed 실패가 RUN id 없이 사라집니다.
        cmdArgs: ["-c", 'exec qa/run.sh "$@"', "qa", String(q.slot), ...combo.args],
        onClose: async (j) => {
          // run.sh 가 qa-start 전에 끝났을 때(잠금·환경 없음)만 남은 줄입니다. 시작한 것은 run.sh 가 닫습니다.
          qaAbandon(db, q.id, `시작 전에 끝남 · exit ${j.code ?? "?"}`);
          qaJobs.delete(j.id);
          setTimeout(pumpQueue, 500);
          return { run: qaRunId(j), queue: q.id, ...(j.cancelledBy ? { cancelledBy: j.cancelledBy } : {}) };
        },
      });
      if (!qaDispatch(db, q.id, job.child.pid)) { try { process.kill(-job.child.pid, "SIGTERM"); } catch {} continue; }
      qaJobs.set(job.id, job);
      busy.add(q.slot); n++;
    }
  } catch (e) {
    console.error("pumpQueue", e);
  } finally { pumping = false; }
}
setInterval(pumpQueue, 5000).unref?.();
setTimeout(pumpQueue, 1000);

// ── 보관 ── 하루 한 번 labdb qa-prune(run.sh 도 끝에 한 번). 화면의 「회수 가능」은 S3 확인 전 추정입니다.
let reclaim = { at: 0, bytes: 0, runs: 0 };
function qaReclaim() {
  if (Date.now() - reclaim.at > 10 * 60_000) {
    try { const plan = prunePlan(db); reclaim = { at: Date.now(), bytes: plan.reduce((a, r) => a + r.bytes, 0), runs: plan.length }; }
    catch { reclaim = { ...reclaim, at: Date.now() }; }
  }
  return reclaim;
}
function autoPrune() {
  const child = spawn(process.execPath, ["--no-warnings", join(HERE, "labdb.mjs"), "qa-prune"], { cwd: ROOT });
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  child.on("close", (code) => {
    reclaim.at = 0;
    const summary = out.trim().split("\n").at(-1)?.slice(0, 200);
    if (code !== 0 || summary !== "지울 것 없음") audit({ actor: "관제", action: "qa-prune", args: [], exit: code, summary });
  });
}
setTimeout(autoPrune, 10 * 60_000).unref?.();
setInterval(autoPrune, 24 * 3600_000).unref?.();

/** S3 에 있는 그 실행의 파일(키 → 크기). 로컬에서 지운 뒤에도 화면이 보여 주려고 씁니다. 10분 캐시. */
const s3Lists = new Map();
async function s3Files(id) {
  const hit = s3Lists.get(id);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.files;
  const [, bucket, base] = /^s3:\/\/([^/]+)\/(.+)$/.exec(QA_S3);
  const raw = await sh("aws", ["s3api", "list-objects-v2", "--region", "ap-northeast-2", "--bucket", bucket,
    "--prefix", `${base}/${id}/`, "--output", "json"]);
  const files = new Map((raw ? JSON.parse(raw).Contents ?? [] : []).map((o) => [o.Key.slice(base.length + id.length + 2), o.Size]));
  s3Lists.set(id, { at: Date.now(), files });
  return files;
}
/** `qa/runs/<id>/` 밑의 파일 목록 + 로컬에 없고 S3 에만 있는 것(`where: "s3"`). html/ 은 뺍니다 -- 수백 개입니다. */
async function runFiles(id) {
  const root = join(RUNS, id), out = [];
  async function walk(dir) {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = join(dir, e.name), rel = relative(root, full);
      if (e.isDirectory()) { if (rel !== "html") await walk(full); }
      else if (e.isFile()) { const st = await stat(full); out.push({ path: rel, size: st.size, where: "local", mtime: st.mtime.toISOString(), btime: st.birthtimeMs ? st.birthtime.toISOString() : null }); }
    }
  }
  await walk(root);
  // 보관 규칙이 지운 실행(pruned.json)이거나 폴더가 없으면 S3 를 봅니다.
  if (!id.startsWith("q_") && (!out.length || out.some((f) => f.path === "pruned.json"))) {
    const have = new Set(out.map((f) => f.path));
    for (const [path, size] of await s3Files(id))
      if (!have.has(path) && !path.startsWith("html/")) out.push({ path, size, where: "s3" });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

const QA_TYPES = {
  ".webm": "video/webm", ".png": "image/png", ".zip": "application/zip", ".wav": "audio/wav",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".yml": "text/plain; charset=utf-8", ".jsonl": "text/plain; charset=utf-8",
  // 🔴 html 은 **글자로** 냅니다. 이 출처(관제)에서 남의 스크립트가 돌면 버튼을 대신 누릅니다.
  ".html": "text/plain; charset=utf-8",
};

/** 🔴 **`qa/runs/<id>/` 밖으로 못 나갑니다.** `..`·절대경로는 `resolve` 가 풀고,
 *  심볼릭 링크는 `realpath` 가 풉니다 -- 둘 다 푼 뒤에 앞머리를 봅니다. */
async function sendRunFile(req, res, id, rel) {
  const base = await realpath(join(RUNS, id)).catch(() => null);
  const file = base ? await realpath(resolve(base, rel)).catch(() => null) : null;
  if (!file || !file.startsWith(base + sep)) return sendS3File(res, id, rel);
  return sendLocal(req, res, file);
}

async function sendLocal(req, res, file) {
  const st = await stat(file);
  if (!st.isFile()) return json(res, 404, { error: "파일이 아닙니다" });
  const head = {
    "content-type": QA_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "accept-ranges": "bytes", "x-content-type-options": "nosniff", "cache-control": "private, max-age=60",
  };
  // `<video>` 는 Range 로 끊어 받습니다. 206 이 없으면 되감기가 안 됩니다.
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (m && (m[1] || m[2])) {
    const size = st.size;
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...head, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}` });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, "content-length": st.size });
  createReadStream(file).pipe(res);
}

const parseJson = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
const depRow = (d) => {
  if (!d) return d;
  const config = parseJson(d.config);
  return { ...d, images: parseJson(d.images), config: config && { ...config, custom: customKeys(config) } };
};

/** 로컬에서 지운 파일은 S3 에서. **S3 목록에 있는 키만** 냅니다(경로를 이어 붙이지 않습니다).
 *  글자(보고서·로그)는 관제를 거쳐 흘리고 — 화면이 fetch 로 읽어서 S3 CORS 를 안 탑니다 —
 *  영상·캡처·trace 는 서명한 주소로 보냅니다(`<video>` 의 되감기·Range 를 S3 가 받습니다). */
async function sendS3File(res, id, rel) {
  const size = (await s3Files(id)).get(rel);
  if (size === undefined) return json(res, 404, { error: "그 파일이 로컬에도 S3 에도 없습니다" });
  const url = `${QA_S3}/${id}/${rel}`;
  const type = QA_TYPES[extname(rel).toLowerCase()];
  if (type?.startsWith("text/") || type?.startsWith("application/json")) {
    res.writeHead(200, { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "private, max-age=60", "x-lab-source": "s3" });
    const child = spawn("aws", ["s3", "cp", "--region", "ap-northeast-2", "--quiet", url, "-"]);
    child.stdout.pipe(res);
    res.on("close", () => child.kill("SIGTERM"));
    return;
  }
  const signed = await sh("aws", ["s3", "presign", "--region", "ap-northeast-2", url, "--expires-in", "3600"]);
  if (!signed) return json(res, 502, { error: "S3 주소를 못 만들었습니다" });
  res.writeHead(302, { location: signed.trim(), "cache-control": "private, max-age=600" });
  res.end();
}

/** 실행이 만든 노트 → 테스트 id. events.jsonl 의 `note` 줄(run.sh 의 DB 판정과 같은 출처). */
async function runNotes(id) {
  const m = new Map();
  for (const l of (await readFile(join(RUNS, id, "events.jsonl"), "utf8").catch(() => "")).split("\n")) {
    if (!l.includes('"note"')) continue;
    try { const e = JSON.parse(l); const n = /\/notes\/([0-9A-Z]{13})\b/.exec(e.url ?? "")?.[1]; if (e.kind === "note" && n && !m.has(n)) m.set(n, e.test ?? null); } catch { /* 줄 하나 */ }
  }
  return m;
}
/** 그 실행이 돈 환경의 postgres 에 SQL 하나, 결과 한 칸을 JSON 으로. 환경이 내려갔거나 새로 떴으면 null. */
function envJson(slot, sql) {
  return new Promise((ok) => {
    const c = spawn("docker", ["exec", "-i", `heymoa-env-${String(slot).padStart(3, "0")}-postgres-1`, "sh", "-c", 'psql -U "$POSTGRES_USER" -d heymoa -At -v ON_ERROR_STOP=1']);
    let out = ""; c.stdout.on("data", (d) => (out += d));
    c.on("close", (code) => { try { ok(code === 0 ? JSON.parse(out || "null") : null); } catch { ok(null); } });
    c.on("error", () => ok(null));
    c.stdin.end(sql);
  });
}
const sqlIn = (ids) => ids.map((n) => `'${n}'`).join(",");   // id 는 위 정규식이 [0-9A-Z]{13} 로 거른 값만
/** 실행의 노트마다 세션(벽시계 시작·회의 축 원점·PCM 조각)·전사 조각·화자 분리 구간. 좌표는 전부 회의 축 ms.
 *  환경을 새로 띄우면 DB 가 비므로 끝난 실행은 실행 폴더 sound.json 에 떠 둡니다(run.sh 가 qa-finish 뒤에 부름). */
async function soundData(id, slot) {
  const saved = join(RUNS, id, "sound.json");
  const old = await readFile(saved, "utf8").then(JSON.parse, () => null);
  // endedAt 은 소리 자리를 맞추는 데 씁니다(09-26). 그 전에 굳힌 sound.json 은 DB 가 아직 있으면 다시 뜹니다.
  // 화자 분리는 실행이 끝난 뒤에 끝나기도 합니다(마지막 테스트 S4 — 20260926T054228Z). 화자 줄이 빈 채 굳었으면 DB 가 있는 동안 다시 뜹니다.
  if (old && old.notes.every((n) => n.sessions.every((s) => "endedAt" in s) && (!n.sessions.length || n.turns.length) && "words" in n && n.words.every((w) => w.length === 4))) return old;
  const notes = await runNotes(id);
  if (!notes.size) return { notes: [] };
  const rows = await envJson(slot, `select coalesce(json_agg(x), '[]') from (select n.id,
    (select coalesce(json_agg(json_build_object('id', s.id, 'startedAt', s.started_at, 'endedAt', s.ended_at, 'offsetMs', s.note_offset_ms,
       'samples', coalesce(s.audio_samples, (select max(a.capture_start_samples + a.bytes / 2) from audio_objects a where a.transcription_session_id = s.id), 0),
       'rate', coalesce(s.sample_rate, 16000), 'ch', coalesce(s.channel_count, 1),
       'objs', (select coalesce(json_agg(json_build_array(a.s3_key, a.capture_start_samples, a.bytes) order by a.capture_start_samples), '[]')
                from audio_objects a where a.transcription_session_id = s.id and a.state = 'COMMITTED')) order by s.started_at), '[]')
     from transcription_sessions s where s.note_id = n.id and s.note_offset_ms is not null and s.started_at is not null) sessions,
    (select coalesce(json_agg(json_build_array(t.started_at_ms, t.ended_at_ms, t.speaker_label, t.text) order by t.sequence), '[]') from transcript_segments t where t.note_id = n.id) segments,
    (select coalesce(json_agg(json_build_array((e.x->>'startMs')::bigint, (e.x->>'endMs')::bigint, e.x->>'speaker',
         (select count(*) from transcription_sessions s2 where s2.note_id = t.note_id and s2.created_at <= ts.created_at)) order by t.sequence, e.ord), '[]')
       from transcript_segments t join transcription_sessions ts on ts.id = t.transcription_session_id, jsonb_array_elements(t.tokens::jsonb) with ordinality as e(x, ord)
      where t.note_id = n.id and t.tokens is not null and e.x ? 'speaker' and e.x->>'text' not in ('<end>', '<fin>')) words,
    (select coalesce(json_agg(json_build_array(d.started_at_ms, d.ended_at_ms, d.speaker_label) order by d.started_at_ms), '[]') from diarization_turns d where d.note_id = n.id) turns
    from notes n where n.id in (${sqlIn([...notes.keys()])})) x`);
  if (!rows?.length && old) return old;
  if (!rows?.length) return { notes: [], gone: "지금 환경 DB 에 이 실행의 노트가 없습니다(환경이나 데이터를 새로 띄움)" };
  // .env 가 아니라 컨테이너 안 값을 봅니다 — secrets.env 로 들어가 .env 에는 없습니다(lab 의 envof_c 와 같은 이유).
  const bucket = (await sh("docker", ["exec", `heymoa-env-${String(slot).padStart(3, "0")}-server-1`, "printenv", "AUDIO_S3_BUCKET"])).trim() || null;
  const out = { notes: rows.map((r) => ({ ...r, test: notes.get(r.id) })), bucket };
  const st = db.prepare("SELECT status FROM qa_runs WHERE id = ?").get(id)?.status;
  if (st && !["queued", "starting", "running"].includes(st)) await writeFile(saved, JSON.stringify(out)).catch(() => {});
  return out;
}
/** 화면용: S3 열쇠·버킷은 빼고, 원고 wav 길이(서버 소리가 없을 때 「원고(추정)」로 대신 놓음)를 붙입니다. */
async function runSound(id, slot) {
  const { notes, gone } = await soundData(id, slot);
  const sec = await scriptSec();
  // 서버 봉인 로그의 head(시작→첫 조각)·tail(끝 조각→닫힘). 프레임 기록 없는 실행의 소리 양 끝을 고정합니다.
  const seal = new Map();
  const log = await readFile(join(RUNS, id, "logs", "server.log"), "utf8").catch(() => "");
  for (const m of log.matchAll(/sessionId=(\w+), seal=\w+, audioSamples=\d+, captureSpanSamples=\d+, elapsedMs=(\d+), headMs=(\d+), tailMs=(\d+)/g))
    seal.set(m[1], { elapsedMs: +m[2], headMs: +m[3], tailMs: +m[4] });
  // words 는 굳힌 sound.json 에도 Soniox 스트림 기준으로 남아 있어 여기서 회의 축으로 옮깁니다(DB 를 다시 안 봐도 옛 실행이 고쳐짐).
  return { notes: notes.map((n) => ({ ...n, words: wordsOnNoteAxis(n.words, n.sessions),
    sessions: n.sessions.map(({ objs, ch, ...x }) => ({ ...x, cap0: objs?.[0]?.[1] ?? 0, ...seal.get(x.id) })) })), ...(gone && { gone }), ...(sec && { script: { sec } }) };
}
/** QA 가 브라우저 마이크(파일 재생)로 흘리는 원고 wav. qa/playwright.config.ts 의 QA_AUDIO 기본값을 읽습니다(run.sh 는 QA_AUDIO 를 바꾸지 않음). */
async function scriptWav() {
  const m = /QA_AUDIO \?\? "\/qa\/([^"]+)"/.exec(await readFile(join(QA_DIR, "playwright.config.ts"), "utf8").catch(() => ""));
  return m ? join(QA_DIR, m[1]) : null;
}
async function scriptSec() {
  const f = await scriptWav();
  if (!f) return null;
  const h = Buffer.alloc(44);
  const fh = await open(f).catch(() => null);
  if (!fh) return null;
  try { await fh.read(h, 0, 44, 0); } finally { await fh.close(); }
  return h.toString("ascii", 36, 40) === "data" ? h.readUInt32LE(40) / h.readUInt32LE(28) : null;
}
const SOUND_CACHE = join(os.tmpdir(), "heymoa-lab-sound");
/** 세션의 PCM 조각을 capture_start_samples 자리에 놓고 wav 머리만 붙입니다(재인코딩 없음). 형식은 세션 열
 *  sample_rate·channel_count, 없으면 서버 CaptureContract(16kHz·모노·s16le). 실패면 사유 글자. */
async function buildWav(id, slot, sid, file) {
  const d = await soundData(id, slot);
  const s = d.notes.flatMap((n) => n.sessions).find((x) => x.id === sid);
  if (!s) return d.gone ?? "이 실행의 녹음이 아닙니다";
  if (!s.objs?.length) return "올라간 소리 조각이 없습니다";
  if (!d.bucket) return "소리 버킷이 없는 환경입니다";
  const fb = 2 * s.ch;
  const total = Math.max(...s.objs.map(([, cap, bytes]) => cap * fb + bytes));
  // ponytail: 세션 하나를 통째로 메모리에(1시간 ≈ 115MB). 길어지면 조각별로 흘리고 Range 를 직접 계산.
  const buf = Buffer.alloc(44 + total);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + total, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(s.ch, 22);
  buf.writeUInt32LE(s.rate, 24); buf.writeUInt32LE(s.rate * fb, 28); buf.writeUInt16LE(fb, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(total, 40);
  for (const [key, cap] of s.objs) {
    const pcm = await new Promise((ok) => {
      const c = spawn("aws", ["s3", "cp", "--region", "ap-northeast-2", "--quiet", `s3://${d.bucket}/${key}`, "-"]);
      const out = []; c.stdout.on("data", (x) => out.push(x));
      c.on("close", (code) => ok(code === 0 ? Buffer.concat(out) : null)); c.on("error", () => ok(null));
    });
    if (!pcm) return "소리 만료(S3 7일)";
    pcm.copy(buf, 44 + cap * fb);
  }
  await mkdir(SOUND_CACHE, { recursive: true });
  await writeFile(`${file}.part`, buf);
  await rename(`${file}.part`, file);
  return null;
}

/** 지금 스펙의 테스트·단계 id. 두 쪽 다 id 가 붙기 전 실행이어도 제목으로 id 를 찾습니다(`043522Z#F1.8`). */
async function specSteps() {
  const out = [];
  for (const f of (await readdir(join(QA_DIR, "tests")).catch(() => [])).filter((f) => f.endsWith(".spec.ts"))) {
    let p; try { p = parseSpec(await readFile(join(QA_DIR, "tests", f), "utf8"), `tests/${f}`); } catch { continue; }
    for (const t of p.tests)
      out.push({ test: t.title, idx: -1, title: t.title, step_id: t.id }, ...t.steps.map((s) => ({ test: t.title, idx: 0, title: s.title, step_id: s.id })));
  }
  return out;
}
const qaSteps = (id) => db.prepare("SELECT test, idx, step_id, title, status, ms, error, loc, t0, t1, rule FROM qa_steps WHERE run_id = ? ORDER BY test, idx").all(id);
/** 실행의 단계와 비교 기준(SHA·단계 소요·새 실패). `base` 를 주면 그 실행(A/B), 아니면 같은 조합·같은 업체 모드에서 이 실행 전의 마지막 통과.
 *  두 쪽 단계에 같은 `key` 를 붙입니다(step_id, 옛 행은 id 뗀 제목) — 화면은 key 로만 맞춥니다. */
function qaStepsAndBaseline(r, base, known = []) {
  const b = baselineRun(db, r, base);
  const { steps, baseline } = alignSteps(qaSteps(r.id), b ? qaSteps(b.id) : [], known);
  // 없으면 null — undefined 면 JSON 에서 키가 빠져 명세(QaRunDetail.baseline 필수)와 어긋납니다.
  return { steps, baseline: !b ? null : { id: b.id, at: b.started_at, deploymentId: b.deployment_id,
    wallMs: b.ended_at ? Date.parse(b.ended_at) - Date.parse(b.started_at) : null,
    sha: { server: b.act_server, ai: b.act_ai, web: b.act_web }, steps: baseline } };
}

/** `/api/qa*` 를 받습니다. 처리했으면 true, 아니면 undefined (아래 404 로 갑니다). */
async function qaRoute(req, res, p, actor) {
  let m;
  if (p === "/api/qa" && req.method === "GET") {
    const q = new URL(req.url, "http://lab").searchParams;
    const state = q.get("state") || "", n = Number(q.get("limit") || QA_PAGE), page = Number(q.get("page") || 1);
    if (!Number.isInteger(page) || page < 1) return json(res, 400, { error: "page 는 1 이상 정수입니다" }), true;
    if (state && !QA_STATES.includes(state)) return json(res, 400, { error: `state 는 ${QA_STATES.join("·")} 중 하나입니다` }), true;
    if (!Number.isInteger(n) || n < 1) return json(res, 400, { error: "limit 은 1 이상 정수입니다" }), true;
    const slot = q.get("slot") || "", period = q.get("period") || "all";
    if (slot && !isSlot(slot)) return json(res, 400, { error: `slot 은 1..${MAX_SLOT} 입니다` }), true;
    if (!["current", "all"].includes(period)) return json(res, 400, { error: "period 는 current·all 입니다" }), true;
    const limit = Math.min(n, QA_PAGE_MAX);
    json(res, 200, { running: qaRunning(), queue: qaQueue(), max: QA_MAX, limit,
      ...qaPage({ page, state, limit, combo: q.get("combo") || "", actor: q.get("actor") || "", cause: q.get("cause") || "", slot: Number(slot) || 0, current: period === "current" ? 1 : 0 }) });
    return true;
  }
  if (p === "/api/qa/combos") {
    const { source, combos } = await qaCombos();
    json(res, 200, { source, combos: combos.map(({ name, label, desc }) => ({ name, label, desc })) });
    return true;
  }
  if (p === "/api/qa/catalog") {
    const slot = new URL(req.url, "http://lab").searchParams.get("slot");
    if (slot && !isSlot(slot)) return json(res, 400, { error: `slot 은 1..${MAX_SLOT} 입니다` }), true;
    json(res, 200, await qaCatalog(slot ? Number(slot) : null));
    return true;
  }
  if (p === "/api/qa/run" && req.method === "POST") {
    const b = await body(req);
    const slot = String(b.slot ?? "");
    if (!isSlot(slot) || !existsSync(join(ENVS, `env-${slot.padStart(3, "0")}`, ".env")))
      return json(res, 400, { error: "떠 있는 환경 번호가 아닙니다" }), true;
    const combo = (await qaCombos()).combos.find((c) => c.name === b.combo);
    if (!combo) return json(res, 400, { error: `모르는 조합입니다: ${String(b.combo).slice(0, 60)}` }), true;
    // 실패 배포여도 줄에 넣습니다 — run.sh 의 pf:deploy 가 막고 그 실행이 RUN id·infra/preflight 로 목록에 남습니다.
    // 🔵 **거절하지 않고 줄 세웁니다.** 도는 것이 있으면 뒤에 서고, 앞 것이 끝나면 pumpQueue 가 띄웁니다.
    const id = qaEnqueue(db, { slot: Number(slot), combo: combo.name, specs: combo.specs, actor, source: "ui" });
    await pumpQueue();
    const row = db.prepare("SELECT status, pid FROM qa_runs WHERE id = ?").get(id);
    const job = row?.status === "starting" ? [...qaJobs.values()].find((j) => j.child.pid === row.pid) : null;
    json(res, 202, { queued: id, jobId: job?.id ?? null, position: qaQueue().find((q) => q.id === id)?.position ?? 0 });
    return true;
  }
  if (p === "/api/qa/cancel" && req.method === "POST") {
    // 대기 중이면 줄에서 빼고, 관제가 띄운 것이면 그룹째 칩니다. 터미널 실행은 거기서 멈춥니다.
    const b = await body(req);
    const id = String(b.id ?? "");
    if (qaCancelQueued(db, id, actor)) { audit({ actor, action: "qa-dequeue", args: [id], exit: 0 }); return json(res, 202, { cancelled: id }), true; }
    const row = db.prepare("SELECT pid FROM qa_runs WHERE id = ? AND status IN ('running','starting')").get(id);
    const job = [...qaJobs.values()].find((j) => !j.done && (j.id === b.jobId || (row && j.child.pid === row.pid)));
    if (!job) return json(res, 409, { error: row ? "터미널에서 돈 실행입니다 — 거기서 멈추세요" : "대기 중이거나 도는 실행이 아닙니다" }), true;
    job.cancelledBy = actor;
    // kill 전에 사유를 씁니다 — 뒤따르는 run.sh 의 SIGTERM 사유는 coalesce 라 이것을 덮지 않습니다.
    const runId = row ? id : qaRunId(job);
    if (runId) qaNote(db, runId, `취소 · ${actor}`);
    // 그룹째 칩니다. `docker run` 은 받은 신호를 컨테이너 안 playwright 에 넘깁니다.
    try { process.kill(-job.child.pid, "SIGTERM"); } catch { /* 이미 끝났으면 그만입니다 */ }
    json(res, 202, { jobId: job.id });
    return true;
  }
  // 대기열에서 취소된 줄은 RUN ID 를 못 받아 q_ 로 남습니다 — 목록에서 누르면 여기로 옵니다.
  if ((m = /^\/api\/qa\/run\/(\d{8}T\d{6}Z|q_[0-9A-HJKMNP-TV-Z]{26})$/.exec(p))) {
    const r = db.prepare(`${RUN_SELECT} WHERE r.id = :id`).get({ dead: deadRuns(), id: m[1] });
    if (!r) return json(res, 404, { error: "관제 DB 에 없는 실행입니다" }), true;
    const base = new URL(req.url, "http://lab").searchParams.get("base");
    if (base && (!/^\d{8}T\d{6}Z$/.test(base) || !db.prepare("SELECT 1 FROM qa_runs WHERE id = ?").get(base)))
      return json(res, 404, { error: "기준 실행이 관제 DB 에 없습니다" }), true;
    const files = await runFiles(m[1]);
    json(res, 200, {
      ...toRun(r),
      deployment: depRow(r.deployment_id ? db.prepare("SELECT * FROM deployments WHERE id = ?").get(r.deployment_id) : null),
      checks: db.prepare("SELECT name, verdict, summary FROM qa_checks WHERE run_id = ?").all(m[1])
        .map((k) => ({ ...k, summary: parseJson(k.summary) })),
      files, s3: `${QA_S3}/${m[1]}/`, digest: parseJson(r.digest),
      ...qaStepsAndBaseline(r, base, await specSteps()),
    });
    return true;
  }
  if ((m = /^\/api\/qa\/run\/(\d{8}T\d{6}Z)\/(sound|script\.wav|audio\/([0-9A-Z]{13})\.wav)$/.exec(p))) {
    const slot = db.prepare("SELECT slot FROM qa_runs WHERE id = ?").get(m[1])?.slot;
    if (!slot) return json(res, 404, { error: "관제 DB 에 없는 실행입니다" }), true;
    if (m[2] === "sound") return json(res, 200, await runSound(m[1], slot)), true;
    if (m[2] === "script.wav") {
      const f = await scriptWav();
      if (!f || !existsSync(f)) return json(res, 404, { error: "원고 wav 가 없습니다" }), true;
      await sendLocal(req, res, f);
      return true;
    }
    const file = join(SOUND_CACHE, `${m[1]}-${m[3]}.wav`);
    const err = existsSync(file) ? null : await buildWav(m[1], slot, m[3], file);
    if (err) return json(res, 404, { error: err }), true;
    await sendLocal(req, res, file);
    return true;
  }
  if ((m = /^\/api\/qa\/file\/(\d{8}T\d{6}Z)\/(.+)$/.exec(p))) {
    let rel;
    try { rel = decodeURIComponent(m[2]); } catch { return json(res, 400, { error: "경로" }), true; }
    await sendRunFile(req, res, m[1], rel);
    return true;
  }
  return undefined;
}

/** 슬롯의 배포 이력(최신순). 설정 스냅샷의 비밀은 이미 해시입니다(labdb). */
function deploys(slot, limit) {
  return db.prepare("SELECT * FROM deployments WHERE slot = ? ORDER BY started_at DESC LIMIT ?").all(slot, limit).map(depRow);
}

/** 식별자 하나로 그것과 그 위에서 돈 실행을. 실행 상세의 배포·데이터 링크가 여기로 옵니다. */
function ident(id) {
  const runs = (col) => db.prepare(`${RUN_SELECT} WHERE r.${col} = :id AND r.status != 'queued' ORDER BY r.started_at DESC LIMIT 100`)
    .all({ dead: deadRuns(), id }).map(toRun);
  const gen = (g) => g ? db.prepare("SELECT * FROM data_generations WHERE id = ?").get(g) ?? null : null;
  const livePeriod = (slot) => db.prepare(PERIOD_OF_SLOT).get({ slot })?.period ?? null;
  if (id.startsWith("dep_")) {
    const d = db.prepare("SELECT * FROM deployments WHERE id = ?").get(id);
    return d && { kind: "deployment", id, slot: d.slot, livePeriod: livePeriod(d.slot), deployment: depRow(d), dataGen: gen(d.data_gen_id), runs: runs("deployment_id") };
  }
  if (id.startsWith("data_")) {
    const g = gen(id);
    return g && { kind: "data", id, slot: g.slot, livePeriod: livePeriod(g.slot), dataGen: g,
      deployments: db.prepare("SELECT * FROM deployments WHERE data_gen_id = ? ORDER BY started_at DESC").all(id).map(depRow),
      runs: runs("data_gen_id") };
  }
  return null;
}

// ── HTTP ────────────────────────────────────────────────────────────────────
const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
};

function sse(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  return (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw new Error("too large");
    chunks.push(c);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString());
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://lab");
  const p = url.pathname;
  const actor = actorOf(req);

  // 신원이 필요한데 없으면 **아무것도 안 보여줍니다.** 화면도 상태도 이름이 없으면
  // 안 줍니다 -- 환경 목록만으로도 어떤 PR 을 누가 보고 있는지가 드러납니다.
  if (NEEDS_ID && actor === "local") {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    res.end(`앞단이 신원을 안 실었습니다 (${ID_HEADER}).\n` +
            "이 주소는 Cloudflare Access 뒤에 있어야 합니다.\n");
    return;
  }

  try {
    // 관제 화면은 `ui/` 에서 **맥에서 빌드해** `dist/` 로 떨어집니다.
    // 🔴 **호스트에는 번들러도 node_modules 도 안 갑니다** — 정적 파일만 갑니다.
    //    L-30 이 막은 것은 「호스트에 빌드 도구를 두는 것」이지 빌드 자체가 아닙니다.
    //    문서(`docs.html`)는 한 장짜리라 그대로 둡니다 — 빌드할 것이 없습니다.
    const STATIC = {
      "/": ["dist/index.html", "text/html; charset=utf-8"],
      "/index.html": ["dist/index.html", "text/html; charset=utf-8"],
      "/docs": ["docs.html", "text/html; charset=utf-8"],
      "/shell.css": ["shell.css", "text/css; charset=utf-8"],
    };
    const TYPES = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
      ".map": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
    // 화면 주소(ui/src/lib/route.ts)는 전부 index.html — 새로고침·공유한 주소가 그 화면으로 열립니다.
    const spa = /^\/(env\/[1-9]|new|activity|qa(\/run\/[^/]+)?|ident\/[^/]+)\/?$/.test(p);
    if (STATIC[p] || spa || p.startsWith("/assets/")) {
      const [file, type] = spa ? STATIC["/"] : STATIC[p]
        // `/assets/` 밑은 이름에 해시가 박혀 있습니다. **`..` 를 막습니다** —
        // 경로를 그대로 이어 붙이면 `/assets/../../etc/passwd` 가 열립니다.
        ?? [`dist${p.replace(/\.\.+/g, ".")}`, TYPES[extname(p)] ?? "application/octet-stream"];
      let body;
      try { body = await readFile(join(HERE, file)); }
      catch {
        // 🔴 **빌드를 안 했으면 그렇다고 말합니다.** 예전이라면 404 평문 「없습니다」가
        //    떠서 「관제가 죽었나」로 읽혔습니다 — 무엇을 하면 되는지를 적습니다.
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        return res.end(`관제 화면이 아직 안 구워졌습니다 (${file}).\n\n` +
          `  cd ${HERE}/../ui && npm install && npm run build\n`);
      }
      // 해시가 붙은 것만 캐시합니다. 개발 중에 index.html 이 물리면 「왜 안 바뀌지」로
      // 한참 헤맵니다.
      res.writeHead(200, { "content-type": type,
        "cache-control": p.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store" });
      return res.end(body);
    }

    if (p === "/api/state") return json(res, 200, await snapshot());

    if (p === "/api/audit") return json(res, 200, await auditTail(200));

    if (p === "/api/refs") return json(res, 200, await refs());

    if (p === "/api/host") return json(res, 200, await hostInfo());

    if (p === "/api/deploys") {
      const slot = url.searchParams.get("slot"), limit = Math.min(Number(url.searchParams.get("limit") || 30), 100);
      if (!isSlot(slot) || !Number.isInteger(limit) || limit < 1) return json(res, 400, { error: "slot=1..9, limit=1..100" });
      return json(res, 200, deploys(Number(slot), limit));
    }

    let m0;
    if ((m0 = /^\/api\/ident\/((?:dep|data)_[0-9A-Z]{26})$/.exec(p))) {
      const r = ident(m0[1]);
      return r ? json(res, 200, r) : json(res, 404, { error: "관제 DB 에 없는 식별자입니다" });
    }

    if (p.startsWith("/api/qa") && await qaRoute(req, res, p, actor)) return;

    let m;
    // ⚠️ **화면의 버튼과 이 목록이 같아야 합니다.** 예전에 `smoke` 가 빠져 있어서
    //    「연기」 버튼이 한 번도 동작한 적이 없었습니다(2026-09-15).
    //    `reset` 은 일부러 없습니다 — 데이터를 지우는 것이라 화면에 버튼도 없습니다.
    if ((m = /^\/api\/env\/([1-9])\/(up|down|restart|set|unset|knobs|doctor|safety)$/.exec(p)) && req.method === "POST") {
      const slot = m[1], action = m[2];
      if (!isSlot(slot)) return json(res, 400, { error: "환경 번호가 1..9 가 아닙니다" });
      const b = await body(req);

      let args;
      if (action === "up") {
        args = ["up", slot];
        // web 은 이제 기본으로 뜹니다(L-129). 끄는 쪽이 플래그입니다.
        if (b.web === false) args.push("--no-web");
        if (b.noBuild === true) args.push("--no-build");
        // 🔴 **조합입니다.** 서비스마다 브랜치·SHA·PR 번호를 따로 고를 수 있습니다.
        //    모양을 봅니다 — 아무 문자열이나 넘기면 그대로 셸 인자가 됩니다.
        for (const svc of ["server", "ai", "web"]) {
          const r = b.refs?.[svc];
          if (r === undefined || r === null || r === "") continue;
          if (typeof r !== "string" || !/^(local|#\d{1,6}|[0-9a-f]{40}|[\w.\/-]{1,100})$/.test(r) || r.includes(".."))
            return json(res, 400, { error: `${svc} 의 ref 모양이 이상합니다: ${String(r).slice(0, 40)}` });
          if (r !== "local") args.push(`${svc}=${r}`);
        }
        // 🔴 **조용히 버리지 않습니다.** 예전에는 규칙에 안 맞으면 `--from` 을 그냥 빼고
        //    **평범한 환경을 띄웠습니다** -- 사람은 세트를 시켰는데 다른 것이 뜨고,
        //    작업은 성공으로 끝납니다(2026-09-15). 시킨 것과 다른 일을 하려면 말해야 합니다.
        if (b.from !== undefined) {
          if (typeof b.from !== "string" || !/^[\w가-힣-]{1,64}$/.test(b.from) || b.from === "..")
            return json(res, 400, { error: "그런 이름의 세트는 없습니다" });
          args.push("--from", b.from);
        }
        // 🔵 **주소**: 공인이면 앞단이 하나의 출처를 만들고 쿠키 도메인·이름까지 같이 정해집니다.
        //    화면에서 못 고르던 시절에는 화면으로 만든 환경이 **언제나 로컬**이었습니다.
        // 랩의 환경은 언제나 공인 주소입니다. 화면은 고르게 하지 않습니다.
        if (b.origin !== undefined) {
          if (b.origin !== "local" && b.origin !== "public")
            return json(res, 400, { error: "주소는 local 또는 public 입니다" });
          args.push("--origin", b.origin);
        }
        // 🔵 **저장소별 자유 환경변수.** `lab set N svc:KEY=VAL` 이 `envs/env-00N/<svc>.env`
        //    에 쓰고 compose 가 `env_file` 로 뭅니다. 검증(compose 에 이미 박힌 키인가,
        //    web 이 그 이름을 읽기는 하나)은 **`lab` 이 합니다** -- 여기서 두 벌로 만들면
        //    한쪽만 고쳐집니다. 모양만 봅니다.
        if (b.env !== undefined) {
          if (typeof b.env !== "object" || b.env === null)
            return json(res, 400, { error: "환경변수는 { server: {KEY: VAL} } 모양입니다" });
          for (const [svc, kvs] of Object.entries(b.env)) {
            if (!["server", "ai", "web"].includes(svc))
              return json(res, 400, { error: `저장소는 server · ai · web 입니다: ${svc}` });
            for (const [k, v] of Object.entries(kvs ?? {})) {
              if (!/^[A-Za-z_][A-Za-z0-9_]{0,120}$/.test(k))
                return json(res, 400, { error: `환경변수 이름이 이상합니다: ${String(k).slice(0, 40)}` });
              if (typeof v !== "string" || v.length > 2000 || /[\r\n]/.test(v))
                return json(res, 400, { error: `${k} 의 값이 이상합니다 (줄바꿈은 못 넣습니다)` });
              args.push("--env", `${svc}:${k}=${v}`);
            }
          }
        }
      } else if (action === "set") {
        // 노브 하나가 **키 하나**라는 법이 없습니다. 관측은 `OTEL_SDK_DISABLED` 를
        // 같이 안 바꾸면 **아무 일도 안 납니다** -- 화면에 죽은 노브가 둘 있었습니다
        // (2026-09-15). `lab set` 은 원래 여럿을 받으니 여기만 열어 줍니다.
        const pairs = b.sets && typeof b.sets === "object" ? Object.entries(b.sets)
                    : [[b.key, b.value]];
        if (!pairs.length || pairs.length > 8) return json(res, 400, { error: "바꿀 것이 없거나 너무 많습니다" });
        for (const [k, v] of pairs) {
          if (!isKey(k) || !isValue(v)) return json(res, 400, { error: "키나 값이 규칙에 안 맞습니다" });
          if (isReserved(k)) return json(res, 400, { error: `${k} 는 lab 이 계산합니다` });
        }
        args = ["set", slot, ...pairs.map(([k, v]) => `${k}=${v}`)];
      } else if (action === "unset") {
        // 지우는 것도 여럿을 받습니다 — 한 번에 걷어내는 일이 잦습니다.
        const keys = Array.isArray(b.keys) ? b.keys : [b.key];
        if (!keys.length || keys.length > 8) return json(res, 400, { error: "지울 것이 없거나 너무 많습니다" });
        for (const k of keys) {
          if (!isKey(k)) return json(res, 400, { error: "키가 규칙에 안 맞습니다" });
          if (isReserved(k)) return json(res, 400, { error: `${k} 는 lab 이 계산합니다` });
        }
        args = ["unset", slot, ...keys];
      } else if (action === "restart") {
        args = ["restart", slot];
        if (b.service !== undefined) {
          if (!isService(b.service)) return json(res, 400, { error: "모르는 서비스입니다" });
          args.push(b.service);
        }
      } else {
        args = [action, slot];
      }

      // 겹치면 **거절합니다.** 큐에 쌓지 않습니다 -- 기다리게 하면 왜 안 도는지가 안 보입니다.
      const holder = busySlot.get(String(slot));
      if (holder && !jobs.get(holder)?.done) {
        return json(res, 409, { error: `env-00${slot} 에 아직 도는 작업이 있습니다`, jobId: holder });
      }
      const job = runLab(args, { actor, slot: Number(slot) });
      return json(res, 202, { jobId: job.id });
    }

    if ((m = /^\/api\/job\/([0-9a-f]{8})\/stream$/.exec(p))) {
      const job = jobs.get(m[1]);
      if (!job) return json(res, 404, { error: "그 작업이 없습니다 (30분이 지났거나 서버가 다시 떴습니다)" });
      const send = sse(res);
      send("meta", { args: job.args });
      for (const line of job.lines) send("line", line);
      if (job.done) { send("done", { code: job.code }); return res.end(); }
      job.listeners.add(send);
      req.on("close", () => job.listeners.delete(send));
      return;
    }

    if ((m = /^\/api\/env\/([1-9])\/logs$/.exec(p))) {
      const slot = m[1];
      const service = url.searchParams.get("service");
      if (service && !isService(service)) return json(res, 400, { error: "모르는 서비스입니다" });
      const project = `heymoa-env-${String(slot).padStart(3, "0")}`;
      // 🔴 **내려간 환경의 로그를 달라고 하면 없다고 말합니다.** 예전엔 그대로 docker 를
      //    불러서 `couldn't find env file` 을 내고 스트림을 닫았고, 브라우저의
      //    EventSource 는 닫힌 스트림을 **자동으로 다시 붙습니다** -- 그 둘이 물려
      //    같은 오류가 끝없이 찍혔습니다(2026-09-16 실측: env-002 를 내린 뒤).
      if (!existsSync(join(ENVS, `env-${String(slot).padStart(3, "0")}`, ".env"))) {
        return json(res, 404, { error: `env-00${slot} 가 없습니다 (내려갔습니다)` });
      }
      const args = ["compose", "-p", project, "--env-file",
        join(ENVS, `env-${String(slot).padStart(3, "0")}`, ".env"),
        "-f", join(ROOT, "compose.yml"), "logs", "--tail", "300", "-f"];
      if (service) args.push(service);

      const send = sse(res);
      const child = spawn("docker", args, { cwd: ROOT });
      const push = (c) => { for (const t of c.toString().split("\n")) if (t) send("line", { text: t }); };
      child.stdout.on("data", push);
      child.stderr.on("data", push);
      // **자식을 반드시 죽입니다.** 안 죽이면 창을 닫을 때마다 `logs -f` 가 하나씩 남습니다.
      req.on("close", () => child.kill("SIGTERM"));
      child.on("close", () => res.end());
      return;
    }

    if (p === "/api/ports" && url.searchParams.has("slot")) {
      const slot = url.searchParams.get("slot");
      if (!isSlot(slot)) return json(res, 400, { error: "환경 번호" });
      return json(res, 200, await labOut(["ports", slot]));
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("없습니다");
  } catch (e) {
    json(res, 500, { error: String(e?.message ?? e) });
  }
});

server.listen(PORT, BIND, () => {
  console.log(`heymoa-lab 관제 → http://${BIND}:${PORT}`);
  // 🔴 예전엔 「확인하세요」라고 **부탁만** 했습니다. 부탁은 안 지켜집니다 --
  //    이제 신원이 없으면 403 입니다. 무엇을 요구하는지 여기서 말해 둡니다.
  if (NEEDS_ID) {
    console.warn(`⚠ 루프백이 아닙니다. 모든 요청에 \`${ID_HEADER}\` 를 요구합니다 --`);
    console.warn("  앞단(Cloudflare Access)이 안 실어 주면 화면이 403 만 나옵니다.");
  }
});
