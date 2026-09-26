/** F3.4 이어받기 판정. 문제 목록을 돌려주고 비면 통과입니다. 화면 없이 돌아서 qa/resume.test.mjs 가 잘못된 대역으로 빨강을 봅니다. */
export type Resume = {
  turnId: string;               // F3.1 POST 202 의 turnId
  postsAfterReopen: number;     // 다시 연 뒤 나간 POST /messages 수
  activeTurnId: string | null;  // 다시 연 뒤 첫 GET /messages 의 activeTurn.turnId
  cursor: string | null;        // 그 GET 의 cursor
  afters: (string | null)[];    // 다시 연 뒤 나간 GET …/turns/{turnId}/events 의 after
  prefix: string;               // 닫기 전 화면에 흐르던 답의 앞부분
  final: string;                // 다시 연 화면에서 끝난 답
  stored: string;               // 새로고침 뒤(GET /messages 로만 그린) 같은 답
  lastTurnStatus?: string | null; // 다시 연 뒤 첫 GET /messages 의 lastTurn 이 이 턴이면 그 status
  streamingAtReopen?: boolean;  // 다시 연 화면에 data-streaming 답이 보였나(사람이 보는 「이어받는 그림」)
  grewWhileStreaming?: boolean; // 그 흐르는 답이 화면에서 늘었나 — 끝난 답이 한 번에 그려지면 false
};

/** 다시 열기 전에 턴이 COMPLETED 로 굳었다 — 이어받을 것이 없어 판정 불가(통과도 실패도 아님).
 *  도는 턴의 GET 에도 안 굳은 답이 실리므로(153159Z) 답 유무가 아니라 lastTurn 으로 가립니다. 굳지 않았는데 activeTurn 이 비면 실패입니다. */
export const endedBeforeReopen = (r: Resume) => r.activeTurnId === null && r.lastTurnStatus === "COMPLETED";

/** 다시 연 뒤 첫 GET /messages 의 data → 판정에 쓰는 셋. lastTurn 은 그 턴일 때만 봅니다. */
export const reopenState = (d: any, turnId: string) => ({
  activeTurnId: (d?.activeTurn?.turnId ?? null) as string | null, cursor: (d?.cursor ?? null) as string | null,
  lastTurnStatus: (d?.lastTurn?.turnId === turnId ? d.lastTurn.status ?? null : null) as string | null });

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

export function resumeProblems(r: Resume): string[] {
  const out: string[] = [];
  if (r.postsAfterReopen) out.push(`다시 연 뒤 POST /messages ${r.postsAfterReopen}번 — 재질문`);
  if (r.activeTurnId !== r.turnId) out.push(`GET /messages 의 activeTurn ${r.activeTurnId} ≠ ${r.turnId}`);
  if (r.streamingAtReopen === false) out.push("다시 연 화면에 흐르는 답이 없음 — 굳은 답만 그림");
  if (r.grewWhileStreaming === false) out.push("다시 연 화면의 답이 흐르며 늘지 않음 — 한 번에 그려짐");
  if (!r.afters.length) out.push("다시 연 뒤 events 요청이 없음");
  else if (!r.afters[0]) out.push("events 요청에 after 가 없음 — 처음부터 재생");
  else if (r.cursor && r.afters[0] !== r.cursor) out.push(`events after ${r.afters[0]} ≠ GET 의 cursor ${r.cursor}`);
  const final = flat(r.final), head = flat(r.prefix).slice(0, 20);
  if (!final.startsWith(head)) out.push("끝난 답이 닫기 전 앞부분으로 시작하지 않음");
  else if (final.indexOf(head, 1) > 0) out.push("앞부분이 두 번 나옴 — 중복");
  if (final.length <= flat(r.prefix).length) out.push("다시 연 뒤 답이 늘지 않음");
  if (final !== flat(r.stored)) out.push("화면 답 ≠ 새로고침 뒤 저장된 답(누락·중복)");
  return out;
}

/** F4 대화 흐름 판정. chatId 는 전부 네트워크에서 뜹니다 — 목록 줄에는 id 가 없습니다. */
export type History = {
  first: string;               // 긴 답을 받은 대화
  fresh: string;               // ＋ 뒤 첫 POST 의 chatId
  listed: string[];            // 기록을 열 때 GET …/agent-chats 의 chatId 순서
  followup: string;            // 기록에서 앞 대화를 고른 뒤 POST 의 chatId
  answersAfterReload: number;  // 이어 쓴 뒤 새로고침한 화면의 답 수
  listedAfter: string[];       // 그 새로고침 뒤 GET …/agent-chats 순서
};
export function historyProblems(h: History): string[] {
  const out: string[] = [];
  if (h.fresh === h.first) out.push("새 대화가 앞 대화에 이어 씀 — ＋ 가 새 chatId 를 안 만듦");
  if (!h.listed.includes(h.first)) out.push("기록에 앞 대화가 없음");
  if (h.listed[0] !== h.fresh) out.push(`기록 맨 위가 방금 쓴 대화가 아님 — ${h.listed[0]} ≠ ${h.fresh}`);
  if (h.followup !== h.first) out.push(`기록에서 고른 대화가 아닌 다른 대화로 질문이 감 — ${h.followup}`);
  if (h.answersAfterReload < 2) out.push(`이어 쓴 뒤 새로고침한 화면에 답 ${h.answersAfterReload}개 — 앞 답이 빠짐`);
  if (h.listedAfter[0] !== h.first) out.push("이어 쓴 대화가 기록 맨 위로 올라오지 않음 — 새로고침이 엉뚱한 대화를 엶");
  return out;
}
