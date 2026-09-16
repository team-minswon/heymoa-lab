import * as React from "react";
import { cn } from "@/lib/utils";

/** MiB 를 사람이 읽는 단위로. 1 GiB 를 넘으면 GiB, 아니면 MiB 입니다.
 *  🔴 **줄마다 단위가 달라지면 못 견줍니다** — 한 막대 안에서는 분자·분모가 같은 단위입니다. */
export function fmtSize(miB: number, forceGiB = false) {
  if (forceGiB || miB >= 1024) return `${(miB / 1024).toFixed(miB >= 10240 ? 0 : 1)} GiB`;
  return `${Math.round(miB)} MiB`;
}

export type Seg = { label: string; value: number; color: string };

/**
 * 🔴 **숫자만 찍으면 아무도 못 읽습니다.** `3312` 이 큰지 작은지, 얼마나 남았는지,
 *  그래서 뭘 할 수 있는지가 전부 머릿속 계산이었습니다. 막대 하나에 셋을 같이 냅니다:
 *
 *    ① 무엇이 얼마나 차지했나 — **칸을 나눠** 그립니다(환경별로 색이 다릅니다)
 *    ② 분모가 얼마나 되나    — 오른쪽에 `쓴 것 / 전체`
 *    ③ 그래서 뭘 할 수 있나  — 막대 밑 한 줄(`note`)
 *
 *  ③ 이 없으면 ①②만 예쁘고 판단은 여전히 사람 몫입니다.
 */
export function Meter({
  label, segs, total, note, tone = "dim", right, className,
}: {
  label: string; segs: Seg[]; total: number;
  note?: React.ReactNode; tone?: "ok" | "warn" | "bad" | "dim";
  right?: React.ReactNode; className?: string;
}) {
  const used = segs.reduce((a, s) => a + s.value, 0);
  const pct = total > 0 ? Math.min(100, (used * 100) / total) : 0;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="tag">{label}</span>
        <span className="num text-[11.5px] text-dim">
          {right ?? (
            <>
              <b className={cn("font-semibold",
                tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : "text-ink")}>
                {fmtSize(used, total >= 1024)}
              </b>
              <span className="text-faint"> / {fmtSize(total, total >= 1024)}</span>
              <span className="ml-2 text-faint">{Math.round(pct)}%</span>
            </>
          )}
        </span>
      </div>

      {/* 바닥이 파인 홈이고 칸이 그 위에 앉습니다 — 남은 자리가 눈에 남아야 합니다. */}
      <div className="flex h-2 w-full overflow-hidden rounded-[3px] bg-sunk ring-1 ring-inset ring-line-soft">
        {segs.map((s, i) => (
          <div key={i} title={`${s.label} ${fmtSize(s.value)}`}
            style={{ width: `${total > 0 ? Math.max(0, (s.value * 100) / total) : 0}%`, background: s.color }}
            className="h-full border-r border-[color:var(--lab-sunk)] last:border-r-0 transition-[width] duration-500" />
        ))}
      </div>

      {note && <div className="text-[11px] leading-snug text-dim">{note}</div>}
    </div>
  );
}

/** 지금 값 하나만 보면 올라가는 중인지 내려가는 중인지를 못 봅니다. 4초 × 60 ≈ 4분. */
export function Spark({ data, max, className }: { data: number[]; max: number; className?: string }) {
  if (data.length < 2 || max <= 0) {
    return <div className={cn("h-7 rounded-[3px] bg-sunk", className)} />;
  }
  const W = 200, H = 28, n = data.length;
  const x = (i: number) => (i * W) / (n - 1);
  const y = (v: number) => H - Math.min(1, v / max) * (H - 2) - 1;
  const line = data.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
      className={cn("h-7 w-full rounded-[3px] bg-sunk", className)}>
      <path d={`${line}L${W},${H}L0,${H}Z`} fill="var(--lab-accent)" opacity=".13" />
      <path d={line} fill="none" stroke="var(--lab-accent)" strokeWidth="1.2"
        vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={W} cy={y(data[n - 1])} r="1.8" fill="var(--lab-accent)" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const TONE: Record<string, string> = {
  ok: "var(--lab-ok)", warn: "var(--lab-warn)", bad: "var(--lab-bad)", idle: "var(--lab-idle)",
};
/** 상태 점. **점만 두지 않습니다** — 색맹인 사람에게 초록/주황은 같은 점입니다.
 *  항상 글자와 짝지어 쓰고, 뛰는 것은 「뜨는 중」일 때만입니다. */
export function Dot({ tone, pulse }: { tone: keyof typeof TONE; pulse?: boolean }) {
  return (
    <span className="relative inline-flex size-2 shrink-0">
      {pulse && (
        <span className="absolute inset-0 animate-ping rounded-full opacity-60"
          style={{ background: TONE[tone] }} />
      )}
      <span className="relative size-2 rounded-full" style={{ background: TONE[tone] }} />
    </span>
  );
}
