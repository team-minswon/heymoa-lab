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
