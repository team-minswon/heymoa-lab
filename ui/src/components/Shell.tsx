import * as React from "react";
import { Plus, ScrollText, History, BookOpen, RefreshCw, FlaskConical } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Dot, fmtSize } from "@/components/Meter";
import { ENV_MiB, envState, type Env } from "@/lib/lab";
import type { Host } from "@/lib/box";
import { cn } from "@/lib/utils";

export type View = { kind: "env"; slot: number } | { kind: "new" } | { kind: "activity" };

const TONE = { run: "ok", busy: "warn", fail: "bad", idle: "idle" } as const;

function NavItem({
  icon, label, active, onClick, right, indent,
}: {
  icon?: React.ReactNode; label: React.ReactNode; active?: boolean;
  onClick?: () => void; right?: React.ReactNode; indent?: boolean;
}) {
  return (
    <button onClick={onClick}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2 rounded-control px-2 py-[7px] text-left text-[12.5px] transition-colors",
        indent && "pl-2.5",
        active ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/55 hover:text-body")}>
      {icon && <span className="grid size-4 shrink-0 place-items-center [&_svg]:size-3.5">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {right}
    </button>
  );
}

/** 계기 하나 — 숫자 옆에 **얇은 막대**를 같이 둡니다. 바닥 띠에 자리가 없다고
 *  숫자만 남기면 45% 가 높은지 낮은지를 또 사람이 세어야 합니다. */
function Gauge({ label, used, total, tone }: { label: string; used: number; total: number; tone?: "warn" | "bad" }) {
  const pct = total > 0 ? Math.min(100, (used * 100) / total) : 0;
  return (
    <span className="flex items-center gap-1.5" title={`${label} ${fmtSize(used)} / ${fmtSize(total)}`}>
      <span className="tag">{label}</span>
      <span className="h-1 w-12 overflow-hidden rounded-full bg-sunk ring-1 ring-inset ring-line-soft">
        <span className="block h-full transition-[width] duration-500"
          style={{ width: `${pct}%`,
            background: tone === "bad" ? "var(--lab-bad)" : tone === "warn" ? "var(--lab-warn)" : "#4a5563" }} />
      </span>
      <span className="num text-[10.5px] text-dim">
        {total > 0 ? `${fmtSize(used, true)}/${fmtSize(total, true)}` : "못 읽음"}
      </span>
    </span>
  );
}

/**
 * 🔴 **박스 형편을 본문에서 바닥 띠로 내렸습니다.** 늘 켜 두는 계기판에서 그것은
 *  「지금 무엇을 하는가」가 아니라 **배경**입니다 — 본문 한 칸을 통째로 차지하면
 *  정작 봐야 할 환경이 아래로 밀립니다. 대신 **항상 보입니다.**
 */
export function Shell({
  envs, host, view, onView, onNew, onLogs, fresh, stale, onRefresh, domain, children,
}: {
  envs: Env[]; host: Host | null; view: View; onView: (v: View) => void;
  onNew: () => void; onLogs: () => void;
  fresh: string; stale: boolean; onRefresh: () => void;
  domain: string | null; children: React.ReactNode;
}) {
  const free = host ? Math.max(0, host.mem.total - host.mem.used) : 0;
  const swapPct = host?.swap.total ? (host.swap.used * 100) / host.swap.total : 0;
  const diskPct = host?.disk.total ? (host.disk.used * 100) / host.disk.total : 0;

  return (
    <div className="grid h-dvh grid-rows-[1fr_auto] overflow-hidden">
      <div className="grid min-h-0 grid-cols-[208px_minmax(0,1fr)]">

        {/* ── 왼쪽 레일 ── */}
        <nav className="flex min-h-0 flex-col gap-1 overflow-y-auto border-r border-line bg-panel px-2.5 py-3">
          <div className="mb-2 flex items-center gap-2 px-1.5">
            <FlaskConical className="size-4 text-[color:var(--lab-ok)]" />
            <span className="num text-[13px] font-semibold tracking-[.01em] text-ink">heymoa 랩</span>
          </div>

          <div className="tag px-2 pt-1 pb-1">환경</div>
          {envs.map((e) => {
            const st = TONE[envState(e)];
            return (
              <NavItem key={e.slot} indent active={view.kind === "env" && view.slot === e.slot}
                onClick={() => onView({ kind: "env", slot: e.slot })}
                icon={<Dot tone={st} pulse={st === "warn"} />}
                label={<span className="num">{e.name}</span>}
                right={<span className="num text-[10px] text-faint">{e.running}/{e.total}</span>} />
            );
          })}
          {!envs.length && (
            <p className="px-2.5 py-1 text-[11px] leading-snug text-faint">
              아직 한 벌도 없습니다
            </p>
          )}
          <NavItem indent icon={<Plus />} label="새 환경" active={view.kind === "new"} onClick={onNew} />

          <Separator className="my-2 bg-line-soft" />

          <NavItem icon={<ScrollText />} label="로그" onClick={onLogs} />
          <NavItem icon={<History />} label="기록" active={view.kind === "activity"}
            onClick={() => onView({ kind: "activity" })} />
          <a href="/docs" className="flex w-full items-center gap-2 rounded-control px-2 py-[7px]
                                     text-[12.5px] text-dim transition-colors hover:bg-secondary/55 hover:text-body">
            <span className="grid size-4 shrink-0 place-items-center"><BookOpen className="size-3.5" /></span>
            문서
          </a>

          <div className="flex-1" />
          {domain && (
            <div className="px-2 pb-1">
              <div className="tag mb-0.5">바깥 주소</div>
              <div className="num truncate text-[10.5px] text-faint" title={`env-00N.${domain}`}>
                env-00N.{domain}
              </div>
            </div>
          )}
        </nav>

        {/* ── 본문 ── */}
        <main className="min-h-0 overflow-y-auto thin-scroll">{children}</main>
      </div>

      {/* ── 바닥 띠 — 기계 한 대의 형편. 늘 같은 자리에 있습니다. ── */}
      <footer className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line
                         bg-panel px-4 py-2">
        <span className="flex items-center gap-2">
          <Dot tone={host ? "ok" : "bad"} />
          <span className="text-[11.5px] text-body">{host ? "박스 돌고 있음" : "박스를 못 읽었습니다"}</span>
        </span>
        <span className="hidden text-faint sm:inline">·</span>

        {host && <>
          <Gauge label="램" used={host.mem.used} total={host.mem.total}
            tone={free < ENV_MiB * 0.5 ? "bad" : free < ENV_MiB ? "warn" : undefined} />
          <Gauge label="스왑" used={host.swap.used} total={host.swap.total}
            tone={swapPct > 20 ? "warn" : undefined} />
          <Gauge label="디스크" used={host.disk.used} total={host.disk.total}
            tone={diskPct > 80 ? "warn" : undefined} />
          <span className="num text-[10.5px] text-faint" title={`${host.cpus}코어`}>
            부하 {host.load[0]?.toFixed(2)}
          </span>
          <span className={cn("text-[11px]", free >= ENV_MiB ? "text-dim" : "text-warn")}>
            {free >= ENV_MiB ? "한 벌 더 들어갑니다" : "한 벌이 안 들어갑니다"}
          </span>
        </>}

        <span className="flex-1" />
        <button onClick={onRefresh}
          className={cn("num flex cursor-pointer items-center gap-1.5 text-[10.5px] transition-colors",
            stale ? "text-warn" : "text-faint hover:text-dim")}>
          <RefreshCw className="size-3" /> {fresh}
        </button>
      </footer>
    </div>
  );
}

