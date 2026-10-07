// 회의 분석(F2.9)·프로젝트 분석(F5) 판정 — 순수 함수라 qa/analysis.test.mjs 가 봅니다.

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
  return out;
}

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
