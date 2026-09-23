import * as React from "react";
import { NewEnv, emptyPlan, type Plan } from "@/components/NewEnv";
import type { Host } from "@/lib/box";

/**
 * 🔵 **틀만 남겼습니다.** 고르는 것도 요약도 버튼도 `NewEnv` 안에 있습니다 --
 *  전에는 요약이 폼 끝에, 버튼이 그보다 더 아래 부모에 있어서 **무엇을 만드는지
 *  보면서 누를 수가 없었습니다.**
 */
export function NewEnvView({
  slot, host, busy, otherJob, domain, onUp,
}: {
  slot: number | null; host: Host | null; busy: boolean;
  otherJob: string | null;            // 다른 환경에 도는 작업의 이름
  domain: string | null;
  onUp: (slot: number, plan: Plan) => void;
}) {
  const plan = React.useRef<Plan>(emptyPlan());

  if (slot === null) {
    return (
      <div className="px-5 py-5">
        <h1 className="text-[15px] font-semibold text-ink">빈 자리 없음</h1>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[1040px] flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
      <h1 className="num text-[17px] font-semibold text-ink">env-00{slot} <span className="font-sans text-[13px] font-normal text-faint">새 환경</span></h1>

      <NewEnv slot={slot} plan={plan.current} domain={domain} host={host} busy={busy}
        blocked={otherJob ? `${otherJob} 작업 중` : null}
        onUp={() => onUp(slot, plan.current)} />
    </div>
  );
}
