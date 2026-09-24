import * as React from "react";
import { NewEnv, emptyPlan, type Plan } from "@/components/NewEnv";
import type { Host } from "@/lib/box";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * 🔵 **틀만 남겼습니다.** 고르는 것도 요약도 버튼도 `NewEnv` 안에 있습니다 --
 *  전에는 요약이 폼 끝에, 버튼이 그보다 더 아래 부모에 있어서 **무엇을 만드는지
 *  보면서 누를 수가 없었습니다.**
 */
export function NewEnvView({
  slots, host, job, domain, onUp,
}: {
  slots: number[];                    // 빈 번호, 오름차순
  host: Host | null;
  job: number | null;                 // 작업이 도는 환경
  domain: string | null;
  onUp: (slot: number, plan: Plan) => void;
}) {
  const plan = React.useRef<Plan>(emptyPlan());
  const [pick, setPick] = React.useState<number | null>(null);
  const slot = pick !== null && slots.includes(pick) ? pick : slots[0] ?? null;

  if (slot === null) {
    return (
      <div className="px-5 py-5">
        <h1 className="text-[15px] font-semibold text-ink">빈 자리 없음</h1>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[1040px] flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
      <h1 className="flex items-center gap-2 text-[17px] font-semibold text-ink">
        <Select value={slot} onValueChange={(v) => setPick(Number(v))}>
          <SelectTrigger aria-label="환경 번호" className="num h-9 w-[120px]"><SelectValue>{(v: number) => `env-00${v}`}</SelectValue></SelectTrigger>
          <SelectContent>{slots.map((n) => <SelectItem key={n} value={n}>env-00{n}</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-[13px] font-normal text-faint">새 환경</span>
      </h1>

      <NewEnv slot={slot} plan={plan.current} domain={domain} host={host} busy={job === slot}
        blocked={job !== null && job !== slot ? `env-00${job} 작업 중` : null}
        onUp={() => onUp(slot, plan.current)} />
    </div>
  );
}
