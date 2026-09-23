import * as React from "react";
import { Plus, History, BookOpen, RefreshCw, FlaskConical, ClipboardCheck } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Dot, fmtSize } from "@/components/Meter";
import { slotColor } from "@/lib/palette";
import { ENV_MiB, envState, type Env } from "@/lib/lab";
import type { Host } from "@/lib/box";
import { cn } from "@/lib/utils";

export type View = { kind: "env"; slot: number } | { kind: "new" } | { kind: "activity" }
  | { kind: "qa" } | { kind: "qa-run"; id: string };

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
      className={cn("relative flex w-full cursor-pointer items-center gap-2.5 rounded-control py-2 pr-2.5 pl-3 text-left text-[13.5px] transition-colors",
        active ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/50 hover:text-body")}>
      {active && (
        <span className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full"
          style={{ background: mark ?? "var(--lab-accent)" }} />
      )}
      {icon && <span className="grid size-4 shrink-0 place-items-center [&_svg]:size-4">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {right}
    </button>
  );
}

/** 계기 하나 — 숫자 옆에 막대를 같이 둡니다. 🔴 **막대는 평소 무채색입니다.**
 *  늘 색이 있으면 진짜 위험할 때 눈에 안 들어옵니다. 문턱을 넘을 때만 호박·주황이 됩니다. */
function Gauge({ label, used, total, tone }: { label: string; used: number; total: number; tone?: "warn" | "bad" }) {
  const pct = total > 0 ? Math.min(100, (used * 100) / total) : 0;
  return (
    <span className="flex items-center gap-2" title={`${label} ${fmtSize(used)} / ${fmtSize(total)}`}>
      <span className="tag">{label}</span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-sunk ring-1 ring-inset ring-line-soft">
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

/**
 * 🔴 **호스트 형편은 본문이 아니라 바닥 띠입니다.** 늘 켜 두는 계기판에서 그것은
 *  「지금 무엇을 하는가」가 아니라 배경입니다 — 본문 한 칸을 차지하면 정작 봐야 할 것이
 *  밀립니다. 대신 **항상 보입니다.**
 */
export function Shell({
  envs, host, view, onView, onNew, fresh, stale, onRefresh, domain, qaRunning, children,
}: {
  envs: Env[]; host: Host | null; view: View; onView: (v: View) => void;
  onNew: () => void; fresh: string; stale: boolean; onRefresh: () => void;
  domain: string | null; qaRunning?: boolean; children: React.ReactNode;
}) {
  const free = host ? Math.max(0, host.mem.total - host.mem.used) : 0;
  const swapPct = host?.swap.total ? (host.swap.used * 100) / host.swap.total : 0;
  const diskPct = host?.disk.total ? (host.disk.used * 100) / host.disk.total : 0;
  const over = host ? host.load[0] > host.cpus : false;

  return (
    <div className="grid h-dvh grid-rows-[minmax(0,1fr)_auto] overflow-hidden">
      <div className="grid min-h-0 grid-cols-[228px_minmax(0,1fr)]">

        {/* ── 레일 ── */}
        <nav className="thin-scroll flex min-h-0 flex-col gap-1 overflow-y-auto border-r border-line bg-panel px-3 py-3.5">
          <div className="mb-3.5 flex items-center gap-2.5 px-1.5">
            <FlaskConical className="size-[18px]" style={{ color: "var(--lab-accent)" }} />
            <span className="flex items-baseline gap-1.5">
              <span className="text-[15.5px] font-semibold tracking-[-.01em] text-ink">HeyMoa</span>
              <span className="num text-[12.5px] font-semibold tracking-[.18em]"
                style={{ color: "var(--lab-accent)" }}>LAB</span>
            </span>
          </div>

          <div className="tag px-3 pb-1.5">환경</div>
          {envs.map((e) => {
            const st = TONE[envState(e)];
            return (
              <NavItem key={e.slot} active={view.kind === "env" && view.slot === e.slot}
                mark={slotColor(e.slot)}
                onClick={() => onView({ kind: "env", slot: e.slot })}
                icon={<Dot tone={st} pulse={st === "warn"} />}
                label={<span className="num">{e.name}</span>}
                right={<span className="num text-[11.5px] text-faint">{e.running}/{e.total}</span>} />
            );
          })}
          {!envs.length && (
            <p className="px-3 py-1 text-[12.5px] text-faint">환경 없음</p>
          )}
          <NavItem icon={<Plus />} label="새 환경" active={view.kind === "new"} onClick={onNew} />

          <Separator className="my-3 bg-line-soft" />

          <NavItem icon={<ClipboardCheck />} label="QA" active={view.kind === "qa" || view.kind === "qa-run"}
            onClick={() => onView({ kind: "qa" })}
            right={qaRunning ? <Dot tone="warn" pulse /> : undefined} />
          <NavItem icon={<History />} label="기록" active={view.kind === "activity"}
            onClick={() => onView({ kind: "activity" })} />
          <a href="/docs" className="flex w-full items-center gap-2.5 rounded-control py-2 pr-2.5 pl-3
                                     text-[13.5px] text-dim transition-colors hover:bg-secondary/50 hover:text-body">
            <span className="grid size-4 shrink-0 place-items-center"><BookOpen className="size-4" /></span>
            문서
          </a>

          <div className="flex-1" />
          {domain && (
            <div className="px-3 pb-1">
              <div className="tag mb-1">바깥 주소</div>
              <div className="num truncate text-[11.5px] text-faint" title={`env-00N.${domain}`}>
                env-00N.{domain}
              </div>
            </div>
          )}
        </nav>

        {/* ── 본문: 스크롤은 각 화면이 알아서 합니다 (로그 칸이 따로 굴러야 합니다) ── */}
        <main className="grid min-h-0 min-w-0 overflow-hidden">{children}</main>
      </div>

      {/* ── 바닥 띠 — 기계 한 대의 형편 ── */}
      <footer className="flex h-11 shrink-0 flex-wrap items-center gap-x-6 gap-y-1 border-t border-line bg-panel px-5">
        <span className="flex items-center gap-2">
          <Dot tone={host ? "ok" : "bad"} />
          <span className="text-[12.5px] text-body">{host ? "호스트 정상" : "호스트 못 읽음"}</span>
        </span>

        {host && <>
          <Gauge label="램" used={host.mem.used} total={host.mem.total}
            tone={free < ENV_MiB * 0.5 ? "bad" : free < ENV_MiB ? "warn" : undefined} />
          <Gauge label="스왑" used={host.swap.used} total={host.swap.total}
            tone={swapPct > 20 ? "warn" : undefined} />
          <Gauge label="디스크" used={host.disk.used} total={host.disk.total}
            tone={diskPct > 80 ? "warn" : undefined} />
          <span className={cn("num text-[12px]", over ? "text-warn" : "text-faint")}
            title={`${host.cpus}코어`}>
            부하 {host.load[0]?.toFixed(2)}
          </span>
          <span className={cn("text-[12.5px]", free >= ENV_MiB ? "text-dim" : "text-warn")}>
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
