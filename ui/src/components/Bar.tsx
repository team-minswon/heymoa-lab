import { memPair } from "@/lib/lab";

/** 사용량 막대. **이 화면의 주인공이라 굵고 크게 갑니다.**
 *  🔴 한도를 못 읽으면 막대를 아예 안 그립니다 — 빈 트랙은 「0% 로 도는 중」으로
 *  읽힙니다. 없는 것을 0 으로 말하지 않습니다. */
export function Bar({ mem, h = 6 }: { mem: string | null; h?: number }) {
  const m = memPair(mem);
  if (!m || !m.limit) return <div className="text-faint num text-[11px]">—</div>;
  const tone = m.pct >= 90 ? "var(--bad)" : m.pct >= 75 ? "var(--warn)" : "var(--ok)";
  return (
    <div className="track w-full" style={{ height: h }}>
      <div className="h-full rounded-[2px] transition-[width] duration-500"
        style={{ width: `${Math.min(100, m.pct)}%`, background: tone }} />
    </div>
  );
}

/** 최근 사용량 흐름. 숫자 하나는 「지금」만 말하고, **자라는 중인지는 말 안 합니다** —
 *  web 이 1,152 → 1,338 → 1,849 로 자라는 것을 이걸로 봅니다. */
export function Spark({ data, w = 120, h = 24 }: { data: number[]; w?: number; h?: number }) {
  if (data.length < 2) return <div style={{ width: w, height: h }} />;
  const max = Math.max(...data, 1);
  const step = w / (data.length - 1);
  const pts = data.map((v, i) => `${(i * step).toFixed(1)},${(h - (v / max) * (h - 2) - 1).toFixed(1)}`);
  return (
    <svg width={w} height={h} className="overflow-visible" aria-hidden>
      <polyline points={pts.join(" ")} fill="none" stroke="var(--dim)" strokeWidth="1.25"
        strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={(data.length - 1) * step} cy={h - (data[data.length - 1] / max) * (h - 2) - 1}
        r="2" fill="var(--accent)" />
    </svg>
  );
}
