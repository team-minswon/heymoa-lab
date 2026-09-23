/** 생성된 훅(gen.ts)이 부르는 fetch. 2xx 가 아니면 ApiError 를 던집니다.
 *  🔴 모든 응답이 JSON 이라고 믿지 않습니다 — 모르는 경로의 404 는 평문 `없습니다` 입니다. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function fetcher<T>(url: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try { r = await fetch(url, init); } catch (e) {
    throw new ApiError(0, `${(e as Error).name} — 관제 응답 없음`);
  }
  const text = await r.text();
  const json = (r.headers.get("content-type") ?? "").startsWith("application/json");
  let body: unknown = text;
  if (json) try { body = JSON.parse(text); } catch { /* 평문으로 둡니다 */ }
  if (!r.ok) throw new ApiError(r.status, (body as { error?: string })?.error ?? text.trim().slice(0, 300));
  return body as T;
}

/** 실패를 확인 창 한 벌(제목·본문)로. */
export const failText = (e: unknown) => e instanceof ApiError
  ? { title: e.status ? `실패 (${e.status})` : "관제 응답 없음", body: e.message }
  : { title: "실패", body: String(e) };

/** orval 이 생성 훅의 오류 타입으로 씁니다. */
export type ErrorType<_E> = ApiError;
