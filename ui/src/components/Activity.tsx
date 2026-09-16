import type { AuditRow } from "@/lib/lab";
import { cn } from "@/lib/utils";

/** 누가 무엇을 눌렀나. **관제에 DB 를 안 두므로** 정본은 `audit.jsonl` 입니다. */
export function Activity({ rows, err }: { rows: AuditRow[]; err?: string }) {
  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-4 px-6 py-6">
      <h1 className="text-[16px] font-semibold text-ink">기록</h1>
      {err && (
        <div className="border-l-2 border-[color:var(--lab-bad)] py-1.5 pl-2.5 text-[11.5px] text-dim">
          기록을 못 남기고 있습니다 ({err}) — 여기서 한 일이 audit.jsonl 에 안 들어갑니다.
        </div>
      )}
      {!rows.length ? (
        <p className="text-[12px] text-dim">아직 남은 것이 없습니다.</p>
      ) : (
        <div className="overflow-hidden rounded-panel border border-line bg-panel divide-y divide-line-soft">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[86px_minmax(0,1fr)_auto] items-baseline gap-3 px-4 py-2">
              <span className="num text-[11px] text-faint">{r.at.slice(11, 19)}</span>
              <span className="num truncate text-[12px] text-body">
                {r.action} <span className="text-dim">{(r.args ?? []).join(" ")}</span>
              </span>
              <span className={cn("num text-[11px]", r.exit === 0 ? "text-faint" : "text-bad")}>
                {r.exit === 0 ? "성공" : `실패 ${r.exit}`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
