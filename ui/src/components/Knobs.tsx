import * as React from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { KNOBS, type Env } from "@/lib/lab";

/** 노브. 실크스크린 라벨 아래 값 하나 — 기계 앞판의 셀렉터 그대로입니다. */
export function Knobs({ env, onSet }: { env: Env; onSet: (k: typeof KNOBS[number], v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-3">
      {KNOBS.map((k) => {
        const cur = k.read ? k.read(env.knobs) : (env.knobs[k.key] ?? k.opts[0]);
        // 🔴 여섯이 전부 같은 모양이면 **무엇을 만졌는지** 매번 다시 읽어야 합니다.
        //    기본값이 아닌 것만 호박색으로 켭니다 — 켜진 노브가 곧 이 환경의 성격입니다.
        const touched = cur !== k.opts[0];
        return (
          <div key={k.key} className="min-w-0">
            <div className="silk mb-1">{k.label}</div>
            <Select value={cur} onValueChange={(v: string | null) => v && onSet(k, v)}>
              <SelectTrigger className={cn("h-7 gap-2 rounded-control border-etch bg-sunk font-mono text-[11px]",
                touched && "border-warn text-warn")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {k.opts.map((o) => (
                  <SelectItem key={o} value={o} className="font-mono text-[11px]">{o}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );
      })}
    </div>
  );
}

/** 밟았던 것을 화면이 **먼저** 말합니다. 로그를 읽고 알아내게 하지 않습니다.
 *  랙 칸 맨 아래에 붙어서, 그 환경의 문제라는 게 자리로 드러납니다. */
export function Hints({ env, state }: { env: Env; state: string }) {
  const out: Array<["warn" | "bad", React.ReactNode]> = [];
  const server = env.services.find((s) => s.name === "server");
  if (server?.health === "unhealthy")
    out.push(["bad", <>server 가 unhealthy 입니다 — 로그에 <code className="font-mono text-ink">Started ApplicationKt</code> 가 있으면 앱이 아니라 헬스체크 문제입니다.</>]);
  else if (env.services.some((s) => s.name === "postgres" && s.state === "exited"))
    out.push(["bad", <>postgres 가 죽었습니다 — PG18 의 마운트 자리는 <code className="font-mono text-ink">/var/lib/postgresql</code> 입니다.</>]);
  else if (state !== "idle" && !env.knobs.AUDIO_S3_BUCKET)
    out.push(["warn", <>AUDIO_S3_BUCKET 이 비어 화자 분리가 <b className="font-semibold text-ink">조용히</b> 안 됩니다.</>]);
  if (env.stale)
    out.push(["warn", <>노브가 <b className="font-semibold text-ink">마지막 기동보다 새것</b>입니다 — <b className="font-semibold text-ink">다시</b> 를 눌러야 실립니다.</>]);
  if (env.knobs.OTEL_SDK_DISABLED === "false" && !env.knobs.OTEL_EXPORTER_OTLP_ENDPOINT)
    out.push(["warn", <>관측을 켰는데 <b className="font-semibold text-ink">보낼 곳이 없습니다</b> — <code className="font-mono text-ink">OTEL_EXPORTER_OTLP_ENDPOINT</code> 가 비면 SDK 가 기동에서 던지고 <b className="font-semibold text-ink">아무것도 안 나갑니다</b>. 앱은 멀쩡해 보입니다.</>]);

  if (!out.length) return null;
  return (
    <div className="flex flex-col gap-1.5 px-4 pb-3.5">
      {out.map(([kind, text], i) => (
        <div key={i} className={cn("border-l-2 py-1.5 pl-2.5 pr-2 text-[11px] leading-snug text-label",
          kind === "bad" ? "border-bad bg-bad/8" : "border-warn bg-warn/8")}>{text}</div>
      ))}
    </div>
  );
}
