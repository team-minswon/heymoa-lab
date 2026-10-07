// 실시간 정리(F1.10)·회의 분석(F2.9)·프로젝트 분석(F5) 판정 — 순수 함수라 qa/analysis.test.mjs 가 봅니다.

/** GET /v1/notes/{id}/proposals 의 data.proposals 중 판정에 쓰는 칸(web lib/notes/proposals/contract.ts proposalHeadSchema). */
export type Proposal = { proposalId: string; kind: string; status: string; content: string };

/** 녹음 중 실시간 정리: 후보가 하나는 섰고, 같은 유형·같은 내용(공백·문장부호 무시)의 열린 후보가 둘 이상 아닌가.
 *  20260926T070421Z — 중지→재개 뒤 같은 할 일이 새 후보로 다시 나와 할 일 4쌍이 글자까지 같았습니다. */
export function liveProblems(ps: Proposal[]): string[] {
  const out: string[] = [];
  if (!ps.length) out.push("실시간 정리 후보 0개");
  const n = new Map<string, number>();
  for (const p of ps) if (p.status === "OPEN") { const k = `${p.kind}:${p.content.replace(/[\s\p{P}]/gu, "")}`; n.set(k, (n.get(k) ?? 0) + 1); }
  const dup = [...n.values()].filter((c) => c > 1).length;
  if (dup) out.push(`같은 내용의 열린 후보 ${dup}쌍`);
  return out;
}

/** GET /v1/notes/{id}/meeting-review 의 항목 중 판정에 쓰는 칸. */
export type ReviewItem = {
  kind: string;
  content: string;
  included: boolean;
  assignee: { type: string; name?: string; label?: string } | null;
};

/** 검토본에 결정·할 일·이슈/질문이 하나씩은 있고, 할 일 담당이 화자 라벨이 아니라 참여자 이름인가. */
export function reviewProblems(items: ReviewItem[], names: string[]): string[] {
  const live = items.filter((i) => i.included && i.content.trim());
  const has = (...kinds: string[]) => live.some((i) => kinds.includes(i.kind));
  const tasks = live.filter((i) => i.kind === "ACTION_ITEM");
  const labeled = tasks.filter((i) => i.assignee?.type === "SPEAKER_LABEL").length;
  const out: string[] = [];
  if (!has("DECISION")) out.push("결정 없음");
  if (!tasks.length) out.push("할 일 없음");
  if (!has("ISSUE", "QUESTION")) out.push("이슈·질문 없음");
  if (labeled) out.push(`담당이 화자 라벨 ${labeled}개`);
  if (tasks.length && !tasks.some((i) => i.assignee?.type === "USER" && names.includes(i.assignee.name ?? ""))) out.push("참여자 이름 담당 없음");
  const unassigned = tasks.filter((i) => !i.assignee).length;
  if (unassigned) out.push(`담당 없는 할 일 ${unassigned}/${tasks.length}`);
  const blank = items.filter((i) => i.included && !i.content.trim()).length;
  if (blank) out.push(`내용 빈 항목 ${blank}`);
  return out;
}

/** GET /v1/notes/{id}/meeting-review/summary 의 data 중 판정에 쓰는 칸(요약 탭 맨 위 「요약」 문단 = lead). */
export type MeetingSummary = { status: string; headline: { text: string } | null; lead: { text: string }[] };

/** 요약이 SUCCEEDED 이고, 문장이 있고, 회의 낱말 중 하나라도 담았나. 성공인데 문장이 비면 그것도 문제입니다. */
export function summaryTextProblems(s: MeetingSummary, words: string[]): string[] {
  if (s.status !== "SUCCEEDED") return [`요약 상태 ${s.status}`];
  const text = [s.headline?.text ?? "", ...s.lead.map((l) => l.text)].join(" ").trim();
  if (!s.lead.some((l) => l.text.trim())) return ["요약 문장 없음"];
  return words.some((w) => text.includes(w)) ? [] : [`요약에 회의 낱말(${words.join("·")}) 없음`];
}

/** 타임라인 「전체 N」이 세는 수 — 안건(AGENDA)은 머리로만 쓰고 세지 않습니다(web lib/notes/proposals/timeline.ts selectTimeline). */
export const timelineCount = (ps: Proposal[]) => ps.filter((p) => p.kind !== "AGENDA").length;

/** server /internal/v1/projects/{id}/knowledge/concept-summary 의 data. */
export type ConceptSummary = {
  approvalVersion: number;
  status: string;
  stale: boolean | null;
  generation: { approvalVersion: number; errorCode?: string | null; unavailableReason?: string | null } | null;
  result: {
    approvalVersion: number;
    summary: { statements: { title: string; explanation: string }[]; unavailableReason: string | null };
  } | null;
};

/** 승인 판 v 의 개념 요약이 어디까지 왔나. 뒤 판이 생성 중이어도 v 이상의 결과가 있으면 done 입니다. */
export function summaryState(s: ConceptSummary, v: number): "wait" | "done" | "failed" {
  if (s.result && s.result.approvalVersion >= v) return "done";
  if ((s.status === "FAILED" || s.status === "UNAVAILABLE") && (s.generation?.approvalVersion ?? -1) >= v) return "failed";
  return "wait";
}

/** 결과 문장이 있고, 요약 불가가 아니며, 회의 낱말 중 하나라도 담았나. */
export function summaryProblems(s: ConceptSummary, words: string[]): string[] {
  if (!s.result) return ["결과 없음"];
  const { statements, unavailableReason } = s.result.summary;
  const text = statements.map((x) => `${x.title} ${x.explanation}`).join(" ");
  const out: string[] = [];
  if (!statements.length) out.push("문장 없음");
  if (unavailableReason) out.push(`요약 불가: ${unavailableReason}`);
  if (!words.some((w) => text.includes(w))) out.push(`회의 낱말(${words.join("·")}) 없음`);
  return out;
}
