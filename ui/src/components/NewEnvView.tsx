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
      <div className="mx-auto max-w-[760px] px-6 py-6">
        <h1 className="text-[19px] font-semibold text-ink">빈 자리 없음</h1>
        <p className="mt-2 text-[13.5px] text-dim">하나 내리고 다시 오세요.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[1040px] flex-col gap-6 px-6 py-7">
      <header>
        <h1 className="num text-[21px] font-semibold tracking-[.01em] text-ink">env-00{slot}</h1>
        <p className="mt-2 text-[13.5px] text-dim">
          <b className="text-ink">오른쪽이 지금 뜰 모양.</b> 고칠 것은 왼쪽에서.
        </p>
      </header>

      <NewEnv slot={slot} plan={plan.current} domain={domain} host={host} busy={busy}
        blocked={otherJob ? `${otherJob} 작업 중 · 2코어라 한 번에 하나씩` : null}
        onUp={() => onUp(slot, plan.current)} />
    </div>
  );
}
