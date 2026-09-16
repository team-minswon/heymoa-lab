import * as React from "react";
import { Rocket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NewEnv, type Pick } from "@/components/NewEnv";
import { fmtSize } from "@/components/Meter";
import { ENV_MiB } from "@/lib/lab";
import type { Host } from "@/lib/box";

/** 🔴 **대화상자에서 화면으로 옮겼습니다.** 고를 것이 셋이고 각각 「구워야 하나」가
 *  붙는데, 그것을 320px 모달에 밀어 넣으면 가장 중요한 줄(몇 분 걸리나)이 접힙니다. */
export function NewEnvView({
  slot, host, busy, otherJob, onUp,
}: {
  slot: number | null; host: Host | null; busy: boolean;
  otherJob: string | null;            // 다른 환경에 도는 작업의 이름
  onUp: (slot: number, pick: Pick) => void;
}) {
  const pick = React.useRef<Pick>({ server: "dev", ai: "dev", web: "local" });
  const free = host ? Math.max(0, host.mem.total - host.mem.used) : null;
  const tight = free !== null && free < ENV_MiB;

  if (slot === null) {
    return (
      <div className="mx-auto max-w-[760px] px-6 py-6">
        <h1 className="text-[19px] font-semibold text-ink">자리가 없습니다</h1>
        <p className="mt-2 text-[13.5px] text-dim">하나 내리고 다시 오세요.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-6 px-6 py-7">
      <header>
        <h1 className="num text-[21px] font-semibold tracking-[.01em] text-ink">env-00{slot} 를 조립합니다</h1>
        <p className="mt-2 max-w-[60ch] text-[13.5px] leading-relaxed text-dim">
          저장소 셋의 버전을 골라 <b className="text-ink">heymoa 한 벌</b>로 띄웁니다.
          바깥(화자분리 · 전사 · LLM)은 전부 가짜로 돌고 밖으로 나가는 것은 S3 뿐입니다.
        </p>
      </header>

      <section className="rounded-panel border border-line bg-panel p-5">
        <NewEnv pick={pick.current} />
      </section>

      <div className="flex flex-wrap items-center gap-4">
        <Button size="lg" onClick={() => onUp(slot, pick.current)}
          loading={busy} disabled={tight || !!otherJob}>
          <Rocket /> 띄웁니다
        </Button>
        {otherJob && (
          <span className="text-[13px] text-warn">
            {otherJob} 에 도는 작업이 있습니다 — 2 코어라 한 번에 하나씩 띄웁니다
          </span>
        )}
        {free !== null && (
          <span className={tight ? "text-[13px] text-warn" : "text-[13px] text-faint"}>
            {tight
              ? `램이 ${fmtSize(free)} 밖에 안 남았습니다 — 한 벌은 ${fmtSize(ENV_MiB)} 씁니다`
              : `램 ${fmtSize(free)} 남음 · 한 벌은 대략 ${fmtSize(ENV_MiB)}`}
          </span>
        )}
      </div>
    </div>
  );
}
