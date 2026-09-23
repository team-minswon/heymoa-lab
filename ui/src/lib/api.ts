import type { AuditRow, State } from "./lab";
import type { Host } from "./box";

export type Fail = { title: string; body: string };

/** 🔴 **모든 응답이 JSON 이라고 믿지 않습니다.** 404 는 평문 `없습니다` 를 냅니다 —
 *  `r.json()` 이 거기서 던지면 **아무 일도 안 일어난 것처럼 보입니다.**
 *  「연기」 버튼이 그래서 조용히 죽어 있었습니다(2026-09-15). */
export async function post(path: string, body?: unknown): Promise<{ jobId: string; queued?: string; position?: number } | Fail> {
  let r: Response, text: string;
  try {
    r = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    text = await r.text();
  } catch (e) {
    return { title: "관제에 못 물어봤습니다", body: `${(e as Error).name} — 관제가 떠 있나요?` };
  }
  let j: any = null;
  try { j = JSON.parse(text); } catch { /* 평문일 수 있습니다 */ }
  if (!r.ok) return { title: `실패했습니다 (${r.status})`, body: j?.error ?? text.trim().slice(0, 300) };
  return j ?? {};
}
export const isFail = (r: { jobId: string } | Fail): r is Fail => "title" in r;

export async function getState(): Promise<State> {
  return (await fetch("/api/state")).json();
}
export async function getAudit(): Promise<AuditRow[]> {
  try { return await (await fetch("/api/audit")).json(); } catch { return []; }
}

export type Branch = { name: string; sha: string; when: string; ecr: boolean | null };
/** dev 의 지난 지점 중 ECR 에 이미지가 있는 것. 브랜치 팁은 여기 안 들어옵니다. */
export type Past = { sha: string; subject: string; when: string };
export type Refs = Record<string, { branches: Branch[]; past?: Past[]; error?: string }>;

/** 저장소별로 고를 수 있는 것. ECR 에 이미지가 있으면 빌드를 건너뜁니다. */
export async function getRefs(): Promise<Refs> {
  const r = await fetch("/api/refs");
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/** 호스트 자체의 형편. 🔴 **못 읽으면 `null` 입니다 — 0 이 아닙니다.**
 *  0 으로 돌려주면 화면이 「램이 하나도 안 찼습니다」라고 말하게 됩니다. */
export async function getHost(): Promise<Host | null> {
  try {
    const r = await fetch("/api/host");
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// ── QA ── `platform/server.mjs` 의 `qaRoute` 가 정본입니다. 실행 기록은 관제 DB(labdb)에서 옵니다.
export type Sha3 = { server: string | null; ai: string | null; web: string | null };
export type QaRun = {
  id: string; at: string; endedAt: string | null; slot: number; specs: string[];
  combo: string | null; actor: string | null; source: "ui" | "cli" | null;
  /** DB 에 running 인데 프로세스가 없으면 `cut` 입니다. */
  state: "pass" | "fail" | "running" | "starting" | "cut" | "cancelled";
  exit: number | null; passed: number | null; failed: number | null; flaky: number | null; skipped: number | null;
  /** Playwright 가 잰 시간. `wallMs` 는 시작~끝(웹 대기·전사 대조·업로드 포함). */
  ms: number | null; wallMs: number | null;
  deploymentId: string | null; dataGenId: string | null; depStatus: "ok" | "failed" | "starting" | null;
  /** 실행 시점 배포에서 **컨테이너로 읽은** SHA. */
  sha: Sha3; transcript: "pass" | "fail" | "skip" | null;
  /** 동선 2 의 채팅 담당자 판정(담당자를 참여자 이름으로 답하는가). */
  chat: "pass" | "fail" | null;
  note: string | null; prunedAt: string | null;
};
export type QaCheck = { name: string; verdict: string; summary: Record<string, any> | null };
export type QaStep = { test: string; idx: number; title: string; status: string; ms: number | null; error: string | null };
export type QaBaseline = { id: string; at: string; deploymentId: string | null; wallMs: number | null; sha: Sha3; steps: QaStep[] };
export type QaRunDetail = QaRun & {
  files: QaFile[]; checks: QaCheck[]; deployment: Deployment | null; s3: string;
  /** idx -1 은 테스트 자체의 결과입니다. */
  steps: QaStep[];
  /** 같은 조합에서 이 실행 전의 마지막 통과. */
  baseline: QaBaseline | null;
};
export type QaHistory = { id: string; state: "pass" | "fail"; flaky: number; wallMs: number | null };
export type QaRunning = {
  /** q_… (seed 중) 또는 RUN ID. */
  id: string;
  /** 관제가 띄운 것만 있습니다 — 출력·취소는 이것으로. 터미널 실행은 null. */
  jobId: string | null; actor: string; slot: number; combo: string; at: number;
  runId: string | null; state: "starting" | "running"; source: "ui" | "cli" | null; deploymentId: string | null;
};
export type QaQueued = { id: string; slot: number; combo: string; actor: string | null; source: string | null; queued_at: string; position: number };
/** `page` 쪽(1부터, 기본 25건, 최신순). 범위 밖 page 는 서버가 마지막 쪽으로 맞추고 `page` 에 실제 쪽을 줍니다.
 *  `matched` 는 거른 뒤, `total` 은 거르기 전 전체. */
export type Qa = {
  running: QaRunning[]; queue: QaQueued[]; max: number; runs: QaRun[];
  page: number; pages: number; limit: number; matched: number; total: number; actors: string[];
};
export type QaQuery = { page?: string; state?: string; combo?: string; actor?: string };
export type QaCombo = { name: string; desc: string };
export type QaFile = { path: string; size: number; where: "local" | "s3" };

/** 조합 → 동선(테스트) → 단계. 스펙을 정적으로 읽은 것이라 코드가 바뀌면 따라옵니다. */
export type FlowStep = {
  title: string;
  /** gate = 틀리면 그 동선이 멈춤 · record = expect.soft 만 — 멈추지 않고 ❌ 로 남김 */
  kind: "gate" | "record";
  /** `if (…) await test.step` — 조건에 따라 건너뜁니다. */
  cond: boolean;
  /** 멈추지 않는 판정(expect.soft)의 메시지. */
  soft: string[];
};
export type FlowTest = { spec: string; title: string; accounts: string[]; steps: FlowStep[] };
export type PostCheck = { name: "db" | "transcript"; title: string; kind: "gate" | "record"; detail: string };
export type ComboEntry = {
  name: string; desc: string; specs: string[]; needsSet: string | null;
  /** 끝난 실행 최근 12건(최신 먼저). */
  history: QaHistory[];
  tests: FlowTest[]; post: PostCheck[];
  /** 최근 끝난 실행(최대 5)의 시작~끝 중앙값. */
  estimateMs: number | null; samples: number;
  last: null | {
    id: string; at: string; status: "pass" | "fail"; wallMs: number | null;
    /** idx -1 은 테스트 자체의 결과입니다. */
    steps: { test: string; idx: number; title: string; status: string; ms: number | null }[];
    checks: QaCheck[];
  };
};
export type Catalog = { source: "list" | "specs"; combos: ComboEntry[] };

export type Deployment = {
  id: string; slot: number; action: "up" | "restart" | "observe"; status: "starting" | "ok" | "failed";
  actor: string | null;
  req_server: string | null; req_ai: string | null; req_web: string | null;
  act_server: string | null; act_ai: string | null; act_web: string | null;
  images: Record<string, any> | null;
  config: { env: Record<string, string>; svcEnv: Record<string, Record<string, string>>; compose: string | null;
    profiles: string; fakes: string[] } | null;
  config_hash: string | null; data_gen_id: string | null; lab_sha: string | null;
  exit_code: number | null; note: string | null;
  started_at: string; finished_at: string | null; ended_at: string | null;
};

export async function getQa(q: QaQuery = {}): Promise<Qa | null> {
  const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
  try { const r = await fetch(`/api/qa${s ? `?${s}` : ""}`); return r.ok ? await r.json() : null; } catch { return null; }
}
export async function getQaCatalog(): Promise<Catalog | null> {
  try { const r = await fetch("/api/qa/catalog"); return r.ok ? await r.json() : null; } catch { return null; }
}
export async function getQaRun(id: string): Promise<QaRunDetail | null> {
  try { const r = await fetch(`/api/qa/run/${id}`); return r.ok ? await r.json() : null; } catch { return null; }
}
export async function getDeploys(slot: number): Promise<Deployment[] | null> {
  try { const r = await fetch(`/api/deploys?slot=${slot}`); return r.ok ? await r.json() : null; } catch { return null; }
}
export type DataGen = { id: string; slot: number; volume: string; volume_created_at: string | null; reason: string; started_at: string; ended_at: string | null };
export type Ident =
  | { kind: "deployment"; id: string; slot: number; deployment: Deployment; dataGen: DataGen | null; runs: QaRun[] }
  | { kind: "data"; id: string; slot: number; dataGen: DataGen; deployments: Deployment[]; runs: QaRun[] };
export async function getIdent(id: string): Promise<Ident | null> {
  try { const r = await fetch(`/api/ident/${id}`); return r.ok ? await r.json() : null; } catch { return null; }
}
/** 파일 하나의 주소. 경로에 한글·공백·`→` 가 들어 있어 조각마다 인코딩합니다. */
export const qaFile = (id: string, path: string) =>
  `/api/qa/file/${id}/${path.split("/").map(encodeURIComponent).join("/")}`;
