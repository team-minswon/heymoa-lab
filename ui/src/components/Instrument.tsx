import { cn } from "@/lib/utils";

/** 램프. 랙 왼쪽 귀에 박혀 있고 **글자 없이 상태를 말합니다.** 어두운 쪽에서는 빛납니다. */
export function Lamp({ state, className }: { state: string; className?: string }) {
  return (
    <span className={cn("size-2 shrink-0 rounded-full",
      state === "run" && "bg-ok [box-shadow:var(--glow)_var(--ok)]",
      state === "fail" && "bg-bad [box-shadow:var(--glow)_var(--bad)]",
      state === "busy" && "bg-warn lab-pulse [box-shadow:var(--glow)_var(--warn)]",
      (state === "idle" || state === "off") && "bg-off",
      className)} />
  );
}

/** 랙 귀에 박힌 나사. 「랙」이라는 말을 **글자 없이** 하는 유일한 장치입니다. */
export const Screw = () => <span className="screw" aria-hidden />;

/** 세로 계기 한 칸. 이름은 아래, 값은 그 위, 계기가 맨 위 —
 *  **눈이 맨 윗줄만 훑어도 제일 높은 것을 찾습니다.** 줄로 눕히면 그게 안 됩니다. */
export function Gauge({
  name, used, limit, note,
}: { name: string; used: number | null; limit: number | null; note?: string }) {
  const dead = used === null;
  const pct = dead ? 0 : Math.min(100, Math.round((used! * 100) / (limit || 1)));
  // 🔴 화면과 CLI 가 **다른 말을 하고 있었습니다.** `./lab doctor` 는 85% 에서
  //    경고하는데 화면은 80% 를 아무 표시 없이 그렸습니다.
  const heat = pct >= 85 ? " h" : pct >= 70 ? " w" : "";
  return (
    <div className="flex w-[68px] shrink-0 flex-col gap-[5px]" title={note ?? name}>
      <div className={cn("gauge h-14", heat)}>
        {!dead && <i style={{ height: `${pct}%` }} />}
      </div>
      <div className={cn("text-center font-mono text-[10px] font-medium leading-none",
        dead ? "text-off" : "text-ink")}>
        {dead ? (note ?? "—") : used}
      </div>
      <div className={cn("truncate text-center font-mono text-[9px] leading-none",
        dead ? "text-off" : "text-dim")}>{name}</div>
    </div>
  );
}

/** 계기 하나가 못 읽히는 자리에도 **자리는 남깁니다** — 빈칸이 생기면 줄이 밀려
 *  어제 본 자리와 달라집니다. 계기판은 자리가 안 움직여야 읽힙니다. */
export function GaugeSkeleton() {
  return (
    <div className="flex w-[68px] shrink-0 flex-col gap-[5px]">
      <div className="gauge h-14 opacity-60" />
      <div className="h-[10px] rounded-xs bg-sunk" />
      <div className="h-[9px] rounded-xs bg-sunk" />
    </div>
  );
}
