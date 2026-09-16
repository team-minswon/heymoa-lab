import { Button } from "@/components/ui/button";

/** 위쪽 띠 — 어디에 있는지, 박스가 얼마나 찼는지, 어디로 갈 수 있는지.
 *  🔴 **`/docs` 로 가는 길이 화면에 없었습니다.** 문서를 따로 만들어 두고
 *  링크를 안 걸어 두면, 있는지도 모르는 문서가 됩니다. */
export function TopBar({
  domain, usedMiB, totalMiB, fresh, stale, onRefresh, onNew, canNew,
}: {
  domain: string | null; usedMiB: number; totalMiB: number;
  fresh: string; stale: boolean; onRefresh: () => void; onNew: () => void; canNew: boolean;
}) {
  const pct = totalMiB ? Math.min(100, (usedMiB * 100) / totalMiB) : 0;
  const tone = pct >= 90 ? "var(--bad)" : pct >= 75 ? "var(--warn)" : "var(--ok)";
  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line pb-4">
      <div className="flex items-baseline gap-2.5">
        <span className="font-mono text-[15px] font-semibold tracking-tight">heymoa-lab</span>
        {domain && <span className="num text-[11px] text-faint">{domain}</span>}
      </div>

      <nav className="flex items-center gap-1 text-[12px]">
        <span className="rounded bg-sunk px-2 py-1 text-ink">환경</span>
        <a href="/docs" className="rounded px-2 py-1 text-dim hover:bg-sunk hover:text-ink">문서</a>
      </nav>

      {/* 박스가 얼마나 찼나 — 여기가 「한 벌 더 되나」의 답입니다 */}
      <div className="flex min-w-[190px] flex-1 items-center gap-2.5">
        <span className="tag">박스 램</span>
        <div className="track h-1.5 flex-1">
          <div className="h-full rounded-[2px] transition-[width] duration-500"
            style={{ width: `${pct}%`, background: tone }} />
        </div>
        <span className="num text-[11px] text-dim">
          {usedMiB.toLocaleString()} / {totalMiB.toLocaleString()} MiB
        </span>
      </div>

      <div className="flex items-center gap-2">
        <button onClick={onRefresh}
          className={`num text-[11px] ${stale ? "text-bad" : "text-faint"} hover:text-ink`}>
          {fresh}
        </button>
        <Button size="sm" onClick={onNew} disabled={!canNew}>＋ 새 환경</Button>
      </div>
    </header>
  );
}
