import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Id } from "@/components/Id";
import { identColor } from "@/lib/palette";
import type { AuditRow } from "@/lib/lab";
import { cn } from "@/lib/utils";

const PER = 25;
const COLS = "grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[112px_104px_72px_minmax(0,1fr)_64px]";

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
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-3 px-4 py-4 md:px-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-[17px] font-semibold text-ink">활동</h1>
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
        <p role="alert" className="num text-[12.5px] text-bad">audit.jsonl 쓰기 실패 · {err}</p>
      )}

      {!slice.length ? (
        <p className="text-[12.5px] text-faint">없음</p>
      ) : (
        <div className="border-y border-line">
          <div className={cn("hidden gap-3 border-b border-line-soft px-3 py-1.5 md:grid", COLS)}>
            <span className="tag">시각</span><span className="tag">ID</span>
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
                <div key={r.id ?? i} className={cn("grid items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5", COLS)}>
                  <span className="num text-[12px] text-dim"><span className="text-faint">{t.day}</span> {t.time}</span>
                  <Id id={r.id} className="hidden text-[12px] text-faint md:inline-flex" />
                  <span className="num truncate text-[12.5px]"
                    style={slot ? { color: identColor(`env-00${slot}`) } : undefined}>
                    {slot ? `env-00${slot}` : <span className="text-faint">—</span>}
                  </span>
                  <span className="num col-span-2 truncate text-[13px] text-body md:col-span-1">
                    {r.action} <span className="text-faint">{rest.join(" ")}</span>
                  </span>
                  <span className={cn("num col-start-3 row-start-1 text-right text-[12px] md:col-start-auto md:row-start-auto", r.exit === 0 ? "text-faint" : "text-bad")}>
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
          <Button size="sm" variant="ghost" disabled={p === 0} onClick={() => setPage(p - 1)}>
            <ChevronLeft /> 이전
          </Button>
          <span className="num text-[12.5px] text-dim">
            {p * PER + 1}–{Math.min(list.length, (p + 1) * PER)} <span className="text-faint">/ {list.length}</span>
          </span>
          <Button size="sm" variant="ghost" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
            다음 <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  );
}
