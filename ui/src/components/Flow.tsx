import * as React from "react";
import { Check, Minus, X } from "lucide-react";
import type { ComboEntry, FlowTest, QaHistory, Sha3 } from "@/lib/api";
import { identColor } from "@/lib/palette";
import { cn } from "@/lib/utils";

const p2 = (n: number) => String(n).padStart(2, "0");
export const fmtDur = (ms: number | null | undefined) => ms == null ? "—"
  : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}초` : `${Math.floor(ms / 60_000)}분 ${p2(Math.round(ms / 1000) % 60)}초`;
export const when = (iso: string) => {
  const d = new Date(iso);
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
/** `dep_01K…` 은 앞 열 자가 시각이라 한 날 안에서는 거의 같습니다. 뒤를 보여 줍니다. */
export const shortId = (id: string | null | undefined) => id ? `${id.slice(0, id.indexOf("_") + 1)}…${id.slice(-6)}` : "—";
export const sha7 = (s: string | null | undefined) => !s ? null : /^[0-9a-f]{40}$/.test(s) ? s.slice(0, 7) : s.slice(0, 14);

/** server · ai · web 의 도는 SHA. 없으면 「—」 — 못 읽었거나(컨테이너 없음) web 이 옛 빌드인 것입니다. */
export function Shas({ sha, className }: { sha: Sha3; className?: string }) {
  return (
    <span className={cn("num inline-flex min-w-0 gap-2 truncate text-[11.5px]", className)}>
      {(["server", "ai", "web"] as const).map((k) => (
        <span key={k} className="whitespace-nowrap" title={`${k} ${sha[k] ?? "읽지 못함"}`}>
          <span className="text-faint">{k[0]}</span> <span className={sha[k] ? "text-dim" : "text-faint"}>{sha7(sha[k]) ?? "—"}</span>
        </span>
      ))}
    </span>
  );
}

/** 끝난 실행 최근 N건 — 왼쪽이 오래된 것. 결과가 두 번 이상 뒤집히면 「흔들림」. */
export function History({ items, current, onOpen, className }: {
  items: QaHistory[]; current?: string; onOpen?: (id: string) => void; className?: string;
}) {
  if (!items.length) return null;
  const seq = [...items].reverse();
  const pass = seq.filter((r) => r.state === "pass").length;
  const flips = seq.slice(1).filter((r, i) => r.state !== seq[i].state).length;
  const walls = seq.map((r) => r.wallMs).filter((w): w is number => w != null).sort((a, b) => a - b);
  const med = walls.length ? walls[Math.floor(walls.length / 2)] : null;
  return (
    <span className={cn("num inline-flex items-center gap-2 text-[11.5px] text-dim", className)}>
      <span className="inline-flex items-center gap-[2px]" aria-label={`최근 ${seq.length}건 중 통과 ${pass}`}>
        {seq.map((r) => {
          const cls = cn("block h-2.5 w-1.5 rounded-[1px]", r.state === "pass" ? (r.flaky ? "bg-[color:var(--lab-warn)]" : "bg-[color:var(--lab-ok)]") : "bg-[color:var(--lab-bad)]",
            r.id === current && "outline outline-1 outline-offset-1 outline-ink");
          return onOpen
            ? <button key={r.id} type="button" title={`${r.id} ${r.state}${r.flaky ? ` · 재시도 ${r.flaky}` : ""}`} onClick={(e) => { e.stopPropagation(); onOpen(r.id); }} className={cn(cls, "cursor-pointer")} />
            : <span key={r.id} title={`${r.id} ${r.state}`} className={cls} />;
        })}
      </span>
      <span>{pass}/{seq.length}</span>
      {med != null && <span>{fmtDur(med)}</span>}
      {flips >= 2 && <span className="text-warn">흔들림</span>}
    </span>
  );
}

function Mark({ status }: { status?: string }) {
  if (!status) return <span className="text-[11px] text-faint">—</span>;
  if (status === "passed" || status === "pass")
    return <Check aria-label="통과" className="size-3.5 text-[color:var(--lab-ok)]" />;
  if (status === "failed" || status === "fail" || status === "timedOut")
    return <X aria-label="실패" className="size-3.5 text-[color:var(--lab-bad)]" />;
  return <Minus aria-label={status === "skip" || status === "skipped" ? "건너뜀" : status} className="size-3.5 text-faint" />;
}

/** 계정 칩. 정체색 — 「누구」입니다. */
function Accounts({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <span className="inline-flex items-center gap-1" aria-label={`계정 ${list.join("·")}${list.length > 1 ? " — 두 계정" : ""}`}>
      {list.map((a) => (
        <span key={a} className="num rounded-chip px-1.5 text-[11px] ring-1 ring-inset ring-line"
          style={{ color: identColor(`계정 ${a}`) }}>{a}</span>
      ))}
    </span>
  );
}

/** 판정의 모양. 색이 아니라 **모양**으로 가릅니다 — 신호색은 결과(통과·실패) 전용입니다. */
function Node({ kind }: { kind: "gate" | "record" }) {
  return kind === "gate"
    ? <span aria-hidden className="relative z-[1] mt-[5px] size-2.5 shrink-0 rounded-full bg-body" />
    : <span aria-hidden className="relative z-[1] mt-[5px] size-2.5 shrink-0 rounded-full border-[1.5px] border-dashed border-body bg-panel" />;
}

export function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-faint">
      <span className="inline-flex items-center gap-1.5"><Node kind="gate" /> 멈춤</span>
      <span className="inline-flex items-center gap-1.5"><Node kind="record" /> 기록</span>
      <span className="inline-flex items-center gap-1"><Check className="size-3.5 text-[color:var(--lab-ok)]" />
        <X className="-ml-1 size-3.5 text-[color:var(--lab-bad)]" /> 지난 실행</span>
    </div>
  );
}

type StepLast = Map<string, { status: string; ms: number | null }>;

function Lane({ test, last, compact }: { test: FlowTest; last: StepLast; compact?: boolean }) {
  const self = last.get(`${test.title}\u0000${test.title}\u0000-1`);
  return (
    <li className="border-t border-line">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 py-1.5">
        <span className="min-w-0 flex-1 text-[13px] font-medium text-ink">{test.title}</span>
        <Accounts list={test.accounts} />
        {self && <span className="num inline-flex items-center gap-1 text-[11.5px] text-faint"><Mark status={self.status} />{fmtDur(self.ms)}</span>}
      </div>
      <ol className="relative pb-1.5 before:absolute before:top-2 before:bottom-3 before:left-[4.5px] before:w-px before:bg-line">
        {test.steps.map((s, i) => {
          const r = last.get(`${test.title}\u0000${s.title}`);
          return (
            <li key={i} className="flex gap-2.5 py-[3px]">
              <Node kind={s.kind} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className={cn("min-w-0 flex-1 text-[12.5px]", s.kind === "gate" ? "text-body" : "text-dim")}>
                    {s.title}
                    {s.cond && <span className="ml-1.5 text-[11px] text-faint">조건부</span>}
                  </span>
                  <span className="num inline-flex shrink-0 items-center gap-1 text-[11px] text-faint">
                    <Mark status={r?.status} />{r ? fmtDur(r.ms) : ""}
                  </span>
                </div>
              </div>
            </li>
          );
        })}
        {!test.steps.length && <li className="py-1 text-[12px] text-faint">—</li>}
      </ol>
    </li>
  );
}

/**
 * 조합 하나의 흐름 — 동선(테스트)마다 세로로 단계를 늘어놓고, 지난 실행의 결과·시간을 겹칩니다.
 * 스펙을 정적으로 읽은 카탈로그(`/api/qa/catalog`)라 코드가 바뀌면 다음 읽기에 따라옵니다.
 */
export function FlowDiagram({ entry, compact }: { entry: ComboEntry; compact?: boolean }) {
  const last: StepLast = new Map();
  for (const s of entry.last?.steps ?? [])
    last.set(s.idx === -1 ? `${s.test}\u0000${s.title}\u0000-1` : `${s.test}\u0000${s.title}`, { status: s.status, ms: s.ms });
  const check = (name: string) => entry.last?.checks.find((c) => c.name === name || c.name.startsWith(`${name}:`));
  const steps = entry.tests.reduce((n, t) => n + t.steps.length, 0);
  const two = entry.tests.some((t) => t.accounts.length > 1);

  return (
    <div role="group" aria-label={`조합 ${entry.name} 의 흐름`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="num text-[14px] font-semibold text-ink">{entry.name}</span>
        <span className="num text-[12px] text-dim">
          동선 {entry.tests.length} · 단계 {steps} · {two ? "A·B" : "A"} · {entry.estimateMs ? `약 ${fmtDur(entry.estimateMs)}` : "—"}
        </span>
        {entry.last && <span className="num inline-flex items-center gap-1 text-[12px] text-faint"><Mark status={entry.last.status} />
          {when(entry.last.at)} · {fmtDur(entry.last.wallMs)}</span>}
      </div>
      {!compact && <Legend />}
      <ol className="flex flex-col">
        {entry.tests.map((t) => <Lane key={`${t.spec}:${t.title}`} test={t} last={last} compact={compact} />)}
        {entry.post.length > 0 && (
          <li className="border-t border-line py-1.5">
            <div className="mb-1 text-[13px] font-medium text-ink">실행 뒤</div>
            <ol className="flex flex-col gap-1">
              {entry.post.map((p) => {
                const c = check(p.name);
                const s = c?.summary;
                return (
                  <li key={p.name} className="flex gap-2.5">
                    <Node kind={p.kind} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className={cn("min-w-0 flex-1 text-[12.5px]", p.kind === "gate" ? "text-body" : "text-dim")}>
                          {p.title}
                        </span>
                        <span className="num inline-flex shrink-0 items-center gap-1 text-[11px] text-faint">
                          {c && <Mark status={c.verdict} />}
                          {s && s.total != null && `${s.heard}/${s.total} · ${Number(s.mean).toFixed(2)}`}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </li>
        )}
      </ol>
    </div>
  );
}

/**
 * 조합 고르기. 라디오라 화살표 키로 옮겨 다니고, 마우스를 올리거나 키보드로 머물면
 * 그 조합의 흐름을 미리 봅니다(`onPreview`) — 고르기 전에 무엇이 도는지 봅니다.
 */
export function ComboCards({ combos, value, onChange, onPreview }: {
  combos: ComboEntry[]; value: string; onChange: (name: string) => void; onPreview: (name: string | null) => void;
}) {
  return (
    <div role="radiogroup" aria-label="조합" className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1.5"
      onMouseLeave={() => onPreview(null)}>
      {combos.map((c) => {
        const on = c.name === value;
        const steps = c.tests.reduce((n, t) => n + t.steps.length, 0);
        const two = c.tests.some((t) => t.accounts.length > 1);
        return (
          <label key={c.name} onMouseEnter={() => onPreview(c.name)}
            className={cn("flex cursor-pointer flex-col gap-0.5 rounded-[6px] border px-2.5 py-1.5 transition-colors",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[color:var(--lab-accent)]",
              on ? "border-body bg-secondary" : "border-line hover:bg-secondary/50")}>
            <input type="radio" name="qa-combo" value={c.name} checked={on} className="sr-only"
              onChange={() => onChange(c.name)} onFocus={() => onPreview(c.name)} onBlur={() => onPreview(null)} />
            <span className="flex items-baseline gap-2">
              <span className={cn("num text-[13.5px] font-semibold", on ? "text-ink" : "text-body")}>{c.name}</span>
            </span>
            <span className="num text-[11.5px] text-dim">
              동선 {c.tests.length} · 단계 {steps}{two ? " · A·B" : ""}
            </span>
            <History items={c.history} />
            {c.needsSet && <span className="num text-[11.5px] text-warn">세트 {c.needsSet}</span>}
          </label>
        );
      })}
    </div>
  );
}
