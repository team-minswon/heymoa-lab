import type { AuditRow, State } from "./lab";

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
