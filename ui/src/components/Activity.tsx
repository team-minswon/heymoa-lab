import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { identColor } from "@/lib/palette";
import type { AuditRow } from "@/lib/lab";
import { cn } from "@/lib/utils";

const PER = 25;

/** `2026-09-16T10:14:47.464Z` → `09-16  19:14:47`. 🔴 **시각만 찍으면 어제 것인지 모릅니다** —
 *  랩은 며칠씩 켜 두는 물건이라 「09:47」이 오늘인지 그제인지가 실제로 헷갈렸습니다. */
function when(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { day: iso.slice(0, 10), time: iso.slice(11, 19) };
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    day: `${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`,
  };
}

/** 누가 무엇을 눌렀나. **관제에 DB 를 안 두므로** 정본은 `audit.jsonl` 입니다. */
export function Activity({ rows, err }: { rows: AuditRow[]; err?: string }) {
  const [page, setPage] = React.useState(0);
  const [only, setOnly] = React.useState<"all" | "fail">("all");

  const list = only === "fail" ? rows.filter((r) => r.exit !== 0) : rows;
  const pages = Math.max(1, Math.ceil(list.length / PER));
  const p = Math.min(page, pages - 1);
  const slice = list.slice(p * PER, p * PER + PER);
  const fails = rows.filter((r) => r.exit !== 0).length;

  return (
    <div className="mx-auto flex w-full max-w-[920px] flex-col gap-5 px-6 py-7">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-[19px] font-semibold text-ink">기록</h1>
        <span className="text-[13px] text-dim">관제와 터미널에서 한 일이 전부 남습니다</span>
        <span className="flex-1" />
        <div className="flex rounded-control border border-line p-0.5">
          {([["all", `전체 ${rows.length}`], ["fail", `실패 ${fails}`]] as const).map(([k, label]) => (
            <button key={k} onClick={() => { setOnly(k); setPage(0); }}
              className={cn("cursor-pointer rounded-[5px] px-2.5 py-1 text-[12.5px] transition-colors",
                only === k ? "bg-secondary text-ink" : "text-dim hover:text-body")}>
              {label}
            </button>
          ))}
        </div>
      </header>

      {err && (
        <div className="rounded-block border border-[color:var(--lab-bad)]/35 bg-destructive/10 px-3.5 py-2.5 text-[13px] text-[color:var(--el-error-strong)]">
          기록을 못 남기고 있습니다 ({err}) — 여기서 한 일이 <span className="num">audit.jsonl</span> 에 안 들어갑니다.
        </div>
      )}

      {!slice.length ? (
        <p className="text-[13.5px] text-dim">
          {only === "fail" ? "실패한 작업이 없습니다." : "아직 남은 것이 없습니다."}
        </p>
      ) : (
        <div className="overflow-hidden rounded-panel border border-line bg-panel">
          <div className="grid grid-cols-[58px_80px_88px_minmax(0,1fr)_86px] gap-4 border-b border-line-soft px-4 py-2.5">
            <span className="tag">날짜</span><span className="tag">시각</span>
            <span className="tag">환경</span><span className="tag">한 일</span>
            <span className="tag text-right">결과</span>
          </div>
          <div className="divide-y divide-line-soft">
            {slice.map((r, i) => {
              const t = when(r.at);
              // 인자 첫 칸이 환경 번호입니다 — 색을 붙여 두면 어느 환경 일인지가 눈으로 잡힙니다.
              const slot = (r.args ?? []).find((a) => /^[1-9]$/.test(a));
              const rest = (r.args ?? []).filter((a) => a !== slot);
              return (
                <div key={i} className="grid grid-cols-[58px_80px_88px_minmax(0,1fr)_86px] items-baseline gap-4 px-4 py-2.5">
                  <span className="num text-[12.5px] text-faint">{t.day}</span>
                  <span className="num text-[12.5px] text-dim">{t.time}</span>
                  <span className="num truncate text-[12.5px]"
                    style={slot ? { color: identColor(`env-00${slot}`) } : undefined}>
                    {slot ? `env-00${slot}` : <span className="text-faint">—</span>}
                  </span>
                  <span className="num truncate text-[13.5px] text-body">
                    {r.action} <span className="text-faint">{rest.join(" ")}</span>
                  </span>
                  <span className={cn("num text-right text-[12.5px]", r.exit === 0 ? "text-faint" : "text-bad")}>
                    {r.exit === 0 ? "성공" : `실패 ${r.exit}`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center gap-3">
          <Button size="sm" variant="outline" disabled={p === 0} onClick={() => setPage(p - 1)}>
            <ChevronLeft /> 이전
          </Button>
          <span className="num text-[12.5px] text-dim">
            {p * PER + 1}–{Math.min(list.length, (p + 1) * PER)} <span className="text-faint">/ {list.length}</span>
          </span>
          <Button size="sm" variant="outline" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
            다음 <ChevronRight />
          </Button>
          <span className="flex-1" />
          <span className="text-[12px] text-faint">최근 200건까지 읽습니다</span>
        </div>
      )}
    </div>
  );
}
