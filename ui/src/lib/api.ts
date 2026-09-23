import type { AuditRow, State } from "./lab";
import type { Host } from "./box";

export type Fail = { title: string; body: string };

/** 🔴 **모든 응답이 JSON 이라고 믿지 않습니다.** 404 는 평문 `없습니다` 를 냅니다 —
 *  `r.json()` 이 거기서 던지면 **아무 일도 안 일어난 것처럼 보입니다.**
 *  「연기」 버튼이 그래서 조용히 죽어 있었습니다(2026-09-15). */
export async function post(path: string, body?: unknown): Promise<{ jobId: string } | Fail> {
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

// ── QA ── `platform/server.mjs` 의 `qaRoute` 가 정본입니다.
export type QaRun = {
  id: string; at: string; exit: number | null; slot: number | null; specs: string[];
  passed: number | null; failed: number | null; flaky: number | null; skipped: number | null;
  ms: number | null;
  /** exit 가 없으면 도는 중(`running`)이거나 도중에 끊긴 것(`cut`)입니다. */
  state: "pass" | "fail" | "running" | "cut";
  /** 관제에서 돌린 것만 압니다. 터미널에서 돌린 것은 null. */
  actor: string | null; combo: string | null;
};
export type QaRunning = { jobId: string; actor: string; slot: number; combo: string; at: number; runId: string | null };
/** `page` 쪽(1부터, 기본 25건, 최신순). 범위 밖 page 는 서버가 마지막 쪽으로 맞추고 `page` 에 실제 쪽을 줍니다.
 *  `matched` 는 거른 뒤, `total` 은 거르기 전 전체. */
export type Qa = {
  running: QaRunning | null; runs: QaRun[];
  page: number; pages: number; limit: number; matched: number; total: number; actors: string[];
};
export type QaQuery = { page?: string; state?: string; combo?: string; actor?: string };
export type QaCombo = { name: string; desc: string };
export type QaFile = { path: string; size: number };

export async function getQa(q: QaQuery = {}): Promise<Qa | null> {
  const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
  try { const r = await fetch(`/api/qa${s ? `?${s}` : ""}`); return r.ok ? await r.json() : null; } catch { return null; }
}
export async function getQaCombos(): Promise<{ source: "list" | "specs"; combos: QaCombo[] } | null> {
  try { const r = await fetch("/api/qa/combos"); return r.ok ? await r.json() : null; } catch { return null; }
}
export async function getQaRun(id: string): Promise<(QaRun & { files: QaFile[] }) | null> {
  try { const r = await fetch(`/api/qa/run/${id}`); return r.ok ? await r.json() : null; } catch { return null; }
}
/** 파일 하나의 주소. 경로에 한글·공백·`→` 가 들어 있어 조각마다 인코딩합니다. */
export const qaFile = (id: string, path: string) =>
  `/api/qa/file/${id}/${path.split("/").map(encodeURIComponent).join("/")}`;
