/** 관제가 도커에서 읽어 오는 것. `platform/server.mjs` 의 `snapshot()` 이 정본입니다. */
export type Svc = {
  name: string; state: string; status: string | null;
  health: "healthy" | "unhealthy" | "starting" | null;
  oneShot: boolean; optional: boolean; exitCode: string | null;
  /** 실제로 도는 이미지. **적어 둔 것이 아니라 뜬 것**입니다. */
  image: string | null;
  mem: string | null; startedAt: string | null;
};
export type Reach = { ok: boolean; status?: number; ms?: number; why?: string };
export type Env = {
  slot: number; name: string; host: string | null;
  ports: Record<string, number>; knobs: Record<string, string>;
  stale: boolean; services: Svc[]; running: number; total: number;
  reach?: { server?: Reach; ai?: Reach };
  /** 띄울 때 준 저장소별 환경변수. `envs/env-00N/<svc>.env` 가 정본입니다. */
  custom?: Partial<Record<"server" | "ai" | "web", Record<string, string>>>;
  /** 지금 도는 것의 배포(관제 DB). SHA 는 요청이 아니라 컨테이너에서 읽은 것입니다. */
  deployment?: {
    id: string; action: string; status: "starting" | "ok" | "failed"; actor: string | null;
    act_server: string | null; act_ai: string | null; act_web: string | null; note: string | null; started_at: string;
  } | null;
  dataGen?: string | null;
};
export type State = {
  slots: Env[]; sets: string[]; domain: string | null; maxSlot: number; auditErr?: string;
};
export type AuditRow = { id?: string; at: string; actor?: string; action: string; args?: string[]; exit: number };

export type EnvState = "run" | "busy" | "fail" | "idle";
export const LABEL: Record<EnvState, string> = {
  run: "정상", busy: "기동 중", fail: "멈춤", idle: "내려감",
};

/** 한 번 돌고 끝난 것(`exited 0`)은 실패가 아닙니다 — 마이그레이션과 큐 준비가 그것입니다.
 *  🔴 **일부러 안 띄운 것도 실패가 아닙니다.** `web` 은 `profiles: ["web"]` 이라
 *  `--web` 일 때만 뜹니다. 그걸 실패로 세면 **환경 전체가 「멈춤」**이 됩니다. */
export const failed = (s: Svc) => s.health === "unhealthy"
  || (s.state === "exited" && !(s.oneShot && s.exitCode === "0") && !s.optional);
export const done = (s: Svc) => s.oneShot && s.state === "exited" && s.exitCode === "0";
export const parked = (s: Svc) => s.optional && s.state !== "running";
/** 셈에서 빼는 것 둘: 한 번 돌고 끝난 것, 그리고 일부러 안 띄운 것.
 *  `failed()` 에서만 빼면 「멈춤」은 면해도 **「뜨는 중」에 영원히 머뭅니다.** */
export const counted = (e: Env) => e.services.filter((s) => !done(s) && !parked(s));

export function envState(e: Env): EnvState {
  if (!e.total) return "idle";
  if (e.services.some(failed)) return "fail";
  if (e.services.some((s) => s.health === "starting" || s.state === "created")) return "busy";
  const c = counted(e);
  return c.length > 0 && c.every((s) => s.state === "running") ? "run" : "busy";
}

const toMiB = (v: number, u: string) =>
  u.toUpperCase().startsWith("G") ? v * 1024 : u.toUpperCase().startsWith("K") ? v / 1024 : v;

/** `982.6MiB / 1.172GiB` → `{used: 983, limit: 1200}`.
 *  🔴 **단위를 섞어 보여 주면 못 견줍니다.** 한 줄은 MiB, 다음 줄은 GiB 라
 *  어느 쪽이 큰지 눈으로 안 잡혔습니다. 한 단위로 맞춥니다. */
export function memPair(str: string | null) {
  const m = /^([\d.]+)\s*([KMG]i?B)\s*\/\s*([\d.]+)\s*([KMG]i?B)/i.exec(str ?? "");
  if (!m) return null;
  const used = toMiB(parseFloat(m[1]), m[2]), limit = toMiB(parseFloat(m[3]), m[4]);
  return { used: Math.round(used), limit: Math.round(limit), pct: limit ? (used * 100) / limit : 0 };
}
/** 한도를 못 읽으면 0 입니다 — **모르는 것을 위험으로도, 안전으로도 답하지 않습니다.** */
export const memMiB = (str: string | null) => {
  const m = /^([\d.]+)\s*([KMG]i?B)/i.exec(str ?? "");
  return m ? toMiB(parseFloat(m[1]), m[2]) : 0;
};

/** 얼마나 떠 있었나. **초는 1분 미만일 때만** 보여 줍니다 — 그 뒤로는 소음입니다. */
export function fmtUptime(iso: string | null) {
  if (!iso) return "";
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(sec) || sec < 0) return "";
  if (sec < 60) return `${sec}초`;
  const m = Math.floor(sec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d >= 1) return `${d}일 ${h % 24}시간`;
  if (h >= 1) return `${h}시간 ${m % 60}분`;
  return `${m}분`;
}

/** 이 환경이 **언제부터** 서 있나 = 도는 것 중 제일 오래된 것.
 *  제일 늦게 뜬 것을 쓰면 `restart` 한 번에 uptime 이 0 이 됩니다 — 환경은 안 내렸는데요. */
export const envUptime = (e: Env) => e.services
  .filter((s) => s.state === "running" && s.startedAt)
  .map((s) => s.startedAt!).sort()[0] ?? null;

/** 서비스를 **역할로 묶습니다.** 열한 개를 한 덩어리로 내놓으면 벽입니다 —
 *  postgres 와 fake-soniox 는 고장났을 때 할 일이 완전히 다른데 같이 놓여 있었습니다.
 *  🔴 목록을 손으로 적지 않습니다: 여기 없는 이름은 「그 밖」으로 떨어지지
 *  **사라지지 않습니다**(`ORDER` 배열에서 fake-soniox 를 빼먹은 적이 있습니다). */
export const ROLES = [
  // 🔴 **우리 코드가 맨 앞입니다.** 고장 났을 때 제일 먼저 보는 것이고, 도커가 주는
  //    순서대로 두면 fake 들 뒤로 묻힙니다(실측: server 가 오른쪽 끝에서 두 번째).
  { id: "app", label: "우리 코드", has: (n: string) => ["server", "ai", "web"].includes(n) },
  { id: "store", label: "저장소", has: (n: string) => ["postgres", "valkey", "ministack"].includes(n) },
  { id: "fake", label: "바깥 대역", has: (n: string) => n.startsWith("fake-") },
  { id: "init", label: "한 번만 도는 것", has: (n: string) => n.endsWith("-init") || n.endsWith("-migrate") },
  { id: "etc", label: "그 밖", has: () => true },
];

export type Knob = {
  key: string; label: string; opts: string[];
  sets?: Record<string, Record<string, string>>;
  read?: (k: Record<string, string>) => string;
};
/** 노브는 자유 입력이 아니라 고른 값입니다 — 오타 하나가 환경을 조용히 죽입니다. */
export const KNOBS: Knob[] = [
  { key: "PYANNOTE_MODE", label: "화자분리", opts: ["succeeded", "failed", "status_only"] },
  { key: "PYANNOTE_DROP", label: "웹훅유실", opts: ["0", "1"] },
  { key: "PYANNOTE_SKEW", label: "시계차", opts: ["0", "299", "1200"] },
  { key: "SONIOX_MODE", label: "실시간전사", opts: ["ok", "error", "close", "silent"] },
  { key: "LOG_LEVEL", label: "로그", opts: ["INFO", "DEBUG", "WARNING"] },
  // 🔴 **exporter 만 바꾸면 아무 일도 안 납니다.** `OTEL_SDK_DISABLED` 가 기본 `true` 라
  //    끈 채로 「otlp」 를 골라도 조용히 아무것도 안 나갑니다 — 화면에 **죽은 노브가 둘**
  //    있었습니다(2026-09-15). 한 노브가 세 키를 같이 씁니다.
  {
    key: "관측", label: "관측", opts: ["꺼짐", "로그", "로그+트레이스"],
    sets: {
      "꺼짐": { OTEL_SDK_DISABLED: "true", OTEL_LOGS_EXPORTER: "none", OTEL_TRACES_EXPORTER: "none" },
      "로그": { OTEL_SDK_DISABLED: "false", OTEL_LOGS_EXPORTER: "otlp", OTEL_TRACES_EXPORTER: "none" },
      "로그+트레이스": { OTEL_SDK_DISABLED: "false", OTEL_LOGS_EXPORTER: "otlp", OTEL_TRACES_EXPORTER: "otlp" },
    },
    read: (k) => k.OTEL_SDK_DISABLED === "false"
      ? (k.OTEL_TRACES_EXPORTER === "otlp" ? "로그+트레이스" : "로그") : "꺼짐",
  },
];

/** 🔴 **정점으로 셉니다.** `docker stats` 의 지금 값으로 세면 화면이
 *  「한 벌 더 들어갑니다」라고 해 놓고 **기동에서 터집니다**(L-84). */
// 실측 2026-09-16 (web 을 build+start 로 고정한 뒤): 1,316 · 1,474 · 1,374 MiB.
// 🔴 **정점으로 셉니다.** 지금 값으로 세면 화면이 「한 벌 더 들어갑니다」라고 해 놓고
//    기동에서 터집니다(L-84). 셋 중 제일 큰 것에 조금 얹습니다.
//    ⚠️ web 빌드 정점은 따로 1.4 GiB 를 더 씁니다 — 40초쯤이라 여기 안 넣습니다.
export const ENV_MiB = 1550;
export const MEM_TOTAL = Number(new URLSearchParams(location.search).get("mem") ?? 4096);
