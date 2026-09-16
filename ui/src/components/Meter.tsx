import { cn } from "@/lib/utils";

/** MiB 를 사람이 읽는 단위로. 🔴 **한 자리 안에서는 분자·분모가 같은 단위입니다** —
 *  줄마다 단위가 달라지면 어느 쪽이 큰지가 눈으로 안 잡힙니다. */
export function fmtSize(miB: number, forceGiB = false) {
  if (forceGiB || miB >= 1024) return `${(miB / 1024).toFixed(miB >= 10240 ? 0 : 1)} GiB`;
  return `${Math.round(miB)} MiB`;
}

const TONE: Record<string, string> = {
  ok: "var(--lab-ok)", warn: "var(--lab-warn)", bad: "var(--lab-bad)", idle: "var(--lab-idle)",
};

/** 상태 점. **점만 두지 않습니다** — 색맹인 사람에게 초록/주황은 같은 점입니다.
 *  항상 글자와 짝지어 쓰고, 뛰는 것은 「뜨는 중」일 때만입니다. */
export function Dot({ tone, pulse, className }: { tone: keyof typeof TONE; pulse?: boolean; className?: string }) {
  return (
    <span className={cn("relative inline-flex size-2 shrink-0", className)}>
      {pulse && (
        <span className="absolute inset-0 animate-ping rounded-full opacity-60"
          style={{ background: TONE[tone] }} />
      )}
      <span className="relative size-2 rounded-full" style={{ background: TONE[tone] }} />
    </span>
  );
}
