import * as React from "react";
import { Plus, History, BookOpen, RefreshCw, FlaskConical, ClipboardCheck } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Dot, fmtSize } from "@/components/Meter";
import { slotColor } from "@/lib/palette";
import { ENV_MiB, envState, type Env } from "@/lib/lab";
import type { Host } from "@/lib/box";
import { cn } from "@/lib/utils";

export type View = { kind: "env"; slot: number } | { kind: "new" } | { kind: "activity" }
  | { kind: "qa" } | { kind: "qa-run"; id: string } | { kind: "ident"; id: string };

const TONE = { run: "ok", busy: "warn", fail: "bad", idle: "idle" } as const;

/** 레일의 한 줄. 🔴 **고른 것은 강조색으로만** 표시합니다 — 왼쪽 2px 막대 하나.
 *  배경까지 파랗게 칠하면 그 줄이 「상태가 이상한 것」으로 읽힙니다. */
function NavItem({
  icon, label, active, onClick, right, mark,
}: {
  icon?: React.ReactNode; label: React.ReactNode; active?: boolean;
  onClick?: () => void; right?: React.ReactNode; mark?: string;
}) {
  return (
    <button onClick={onClick}
      className={cn("relative flex shrink-0 cursor-pointer items-center gap-2.5 rounded-control py-1.5 pr-2.5 pl-3 text-left text-[13.5px] transition-colors md:w-full md:py-2",
        active ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/50 hover:text-body")}>
      {active && (
        <span className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full"
          style={{ background: mark ?? "var(--lab-accent)" }} />
      )}
      {icon && <span className="grid size-4 shrink-0 place-items-center [&_svg]:size-4">{icon}</span>}
      <span className="min-w-0 truncate md:flex-1">{label}</span>
      {right}
    </button>
  );
}

/** 계기 하나 — 숫자 옆에 막대. 🔴 **막대는 평소 무채색입니다.**
 *  늘 색이 있으면 진짜 위험할 때 눈에 안 들어옵니다. 문턱을 넘을 때만 호박·주황이 됩니다. */
function Gauge({ label, used, total, tone }: { label: string; used: number; total: number; tone?: "warn" | "bad" }) {
  const pct = total > 0 ? Math.min(100, (used * 100) / total) : 0;
  return (
    <span className="flex items-center gap-2" title={`${label} ${fmtSize(used)} / ${fmtSize(total)}`}>
      <span className="tag">{label}</span>
      <span className="hidden h-1.5 w-14 overflow-hidden sm:block rounded-full bg-sunk ring-1 ring-inset ring-line-soft">
        <span className="block h-full transition-[width] duration-500"
          style={{ width: `${pct}%`,
            background: tone === "bad" ? "var(--lab-bad)" : tone === "warn" ? "var(--lab-warn)" : "#4b5561" }} />
      </span>
      <span className={cn("num text-[12px]", tone ? "text-ink" : "text-dim")}>
        {total > 0 ? `${fmtSize(used, true)} / ${fmtSize(total, true)}` : "못 읽음"}
      </span>
    </span>
  );
}

export function Shell({
  envs, host, view, onView, onNew, fresh, stale, onRefresh, qaRunning, qaQueued, children,
}: {
  envs: Env[]; host: Host | null; view: View; onView: (v: View) => void;
  onNew: () => void; fresh: string; stale: boolean; onRefresh: () => void;
  qaRunning?: number; qaQueued?: number; children: React.ReactNode;
}) {
  const free = host ? Math.max(0, host.mem.total - host.mem.used) : 0;
  const swapPct = host?.swap.total ? (host.swap.used * 100) / host.swap.total : 0;
  const diskPct = host?.disk.total ? (host.disk.used * 100) / host.disk.total : 0;
  const over = host ? host.load[0] > host.cpus : false;
  const reclaim = host?.qaReclaim;

  return (
    <div className="grid h-dvh grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden md:grid-rows-[minmax(0,1fr)_auto]">
      <div className="contents md:grid md:min-h-0 md:grid-cols-[208px_minmax(0,1fr)]">

        <nav className="thin-scroll flex min-w-0 items-center gap-1 overflow-x-auto border-b border-line bg-panel px-2 py-1.5
                        md:min-h-0 md:flex-col md:items-stretch md:overflow-x-visible md:overflow-y-auto md:border-r md:border-b-0 md:px-2.5 md:py-3">
          <div className="flex shrink-0 items-center gap-2 px-1.5 md:mb-3">
            <FlaskConical className="size-4" style={{ color: "var(--lab-accent)" }} />
            <span className="hidden text-[14px] font-semibold text-ink md:inline">HeyMoa <span className="num text-[11.5px] tracking-[.14em]" style={{ color: "var(--lab-accent)" }}>LAB</span></span>
          </div>

          <div className="tag hidden px-3 pb-1 md:block">환경</div>
          {envs.map((e) => {
            const st = TONE[envState(e)];
            return (
              <NavItem key={e.slot} active={view.kind === "env" && view.slot === e.slot}
                mark={slotColor(e.slot)}
                onClick={() => onView({ kind: "env", slot: e.slot })}
                icon={<Dot tone={st} pulse={st === "warn"} />}
                label={<span className="num">{e.name}</span>}
                right={<span className="num hidden text-[11.5px] text-faint md:inline">{e.running}/{e.total}</span>} />
            );
          })}
          <NavItem icon={<Plus />} label="새 환경" active={view.kind === "new"} onClick={onNew} />

          <Separator className="my-2.5 hidden bg-line-soft md:block" />

          <NavItem icon={<ClipboardCheck />} label="QA" active={view.kind === "qa" || view.kind === "qa-run" || view.kind === "ident"}
            onClick={() => onView({ kind: "qa" })}
            right={qaRunning || qaQueued ? (
              <span className="num inline-flex items-center gap-1.5 text-[11px] text-faint">
                {!!qaRunning && <Dot tone="warn" pulse />}{qaRunning || ""}{qaQueued ? `+${qaQueued}` : ""}
              </span>) : undefined} />
          <NavItem icon={<History />} label="활동" active={view.kind === "activity"}
            onClick={() => onView({ kind: "activity" })} />
          <a href="/docs" className="flex shrink-0 items-center gap-2.5 rounded-control py-2 pr-2.5 pl-3
                                     text-[13.5px] text-dim transition-colors hover:bg-secondary/50 hover:text-body md:w-full">
            <span className="grid size-4 shrink-0 place-items-center"><BookOpen className="size-4" /></span>
            문서
          </a>
        </nav>

        <main className="grid min-h-0 min-w-0 overflow-hidden">{children}</main>
      </div>

      <footer className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-t border-line bg-panel px-4 py-2 md:h-10 md:py-0">
        <span className="flex items-center gap-2">
          <Dot tone={host ? "ok" : "bad"} />
          <span className="text-[12px] text-body">{host ? "호스트" : "호스트 못 읽음"}</span>
        </span>

        {host && <>
          <Gauge label="램" used={host.mem.used} total={host.mem.total}
            tone={free < ENV_MiB * 0.5 ? "bad" : free < ENV_MiB ? "warn" : undefined} />
          <span className="hidden md:flex"><Gauge label="스왑" used={host.swap.used} total={host.swap.total}
            tone={swapPct > 20 ? "warn" : undefined} /></span>
          <span className="flex items-center gap-2">
            <Gauge label="디스크" used={host.disk.used} total={host.disk.total}
              tone={diskPct > 80 ? "warn" : undefined} />
            {!!reclaim?.mib && (
              <span className="num text-[12px] text-faint" title={`qa/runs 보관 규칙 · 실행 ${reclaim.runs}건 · 최근 ${reclaim.keep}건 유지`}>
                회수 {fmtSize(reclaim.mib)}
              </span>
            )}
          </span>
          <span className={cn("num hidden text-[12px] md:inline", over ? "text-warn" : "text-faint")} title={`${host.cpus}코어`}>
            부하 {host.load[0]?.toFixed(2)}
          </span>
          <span className={cn("hidden text-[12px] md:inline", free >= ENV_MiB ? "text-faint" : "text-warn")}>
            {free >= ENV_MiB ? "한 벌 여유" : "한 벌 부족"}
          </span>
        </>}

        <span className="flex-1" />
        <button onClick={onRefresh}
          className={cn("num flex cursor-pointer items-center gap-1.5 text-[12px] transition-colors",
            stale ? "text-warn" : "text-faint hover:text-dim")}>
          <RefreshCw className="size-3.5" /> {fresh}
        </button>
      </footer>
    </div>
  );
}
