import * as React from "react";
import { Check, Minus, X } from "lucide-react";
import type { ComboEntry, Deployment, FlowTest, QaHistory, Sha3 } from "@/lib/api";
import { identColor } from "@/lib/palette";
import { When } from "@/components/Id";
import { cn } from "@/lib/utils";

const p2 = (n: number) => String(n).padStart(2, "0");
export const fmtDur = (ms: number | null | undefined) => ms == null ? "—"
  : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}초` : `${Math.floor(ms / 60_000)}분 ${p2(Math.round(ms / 1000) % 60)}초`;
/** `dep_01K…` 은 앞 열 자가 시각이라 한 날 안에서는 거의 같습니다. 뒤를 보여 줍니다. */
export const shortId = (id: string | null | undefined) => id ? `${id.slice(0, id.indexOf("_") + 1)}…${id.slice(-6)}` : "—";
export const sha7 = (s: string | null | undefined) => !s ? null : /^[0-9a-f]{40}$/.test(s) ? s.slice(0, 7) : s.slice(0, 14);

/** server · ai · web 의 도는 SHA. 없으면 「—」 — 못 읽었거나(컨테이너 없음) web 이 옛 빌드인 것입니다. */
export function Shas({ sha, className }: { sha: Sha3; className?: string }) {
  return (
    <span className={cn("num inline-flex min-w-0 gap-2 truncate text-[11.5px]", className)}>
      {(["server", "ai", "web"] as const).map((k) => (
        <span key={k} className="whitespace-nowrap" data-tip={`${k} ${sha[k] ?? "읽지 못함"}`}>
          <span className="text-faint">{k[0]}</span> <span className={sha[k] ? "text-dim" : "text-faint"}>{sha7(sha[k]) ?? "—"}</span>
        </span>
      ))}
    </span>
  );
}

type Config = NonNullable<Deployment["config"]>;
/** 표에서 뺄 것: 포트·슬롯 이름(자리), 이미지·ref(SHA 칸에 있음), LAB_FAKE(바깥 칸에 있음). */
const HIDE = /^(PORT_\w+|LAB_ENV|LAB_REF_\w+|\w+_IMAGE|LAB_FAKE)$/;
const cfgRows = (c: Config): [string, string][] => [
  ...Object.entries(c.env).filter(([k]) => !HIDE.test(k)),
  ...Object.entries(c.svcEnv).flatMap(([s, kv]) => Object.entries(kv).map(([k, v]) => [`${s}:${k}`, v] as [string, string])),
];

/** 배포의 설정 스냅샷을 키=값으로. 기본과 다른 것(`config.custom`)이 위에 진하게. 비밀은 이름만. */
export function ConfigTable({ config, className }: { config: Deployment["config"]; className?: string }) {
  if (!config) return <span className="text-[12px] text-faint">—</span>;
  const custom = new Set(config.custom);
  const rows = cfgRows(config).sort(([a], [b]) => Number(custom.has(b)) - Number(custom.has(a)));
  const secrets = Object.keys(config.secrets ?? {});
  return (
    <dl className={cn("num grid grid-cols-[minmax(0,max-content)_minmax(10rem,1fr)] gap-x-4 gap-y-1 text-[11.5px] leading-snug", className)}>
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className={cn("break-all", custom.has(k) ? "font-medium text-ink" : "text-faint")}>{k}</dt>
          <dd className={cn("break-all", custom.has(k) ? "text-ink" : "text-dim")}>{v || "—"}</dd>
        </React.Fragment>
      ))}
      {secrets.length > 0 && <>
        <dt className="text-faint">비밀</dt>
        <dd className="truncate text-dim" data-tip={secrets.join("\n")}>{secrets.length}개</dd>
      </>}
    </dl>
  );
}

/** 두 배포 사이에 바뀐 것 — SHA · 바깥 · 설정 · 비밀 · compose. 한쪽만 해시인 값(가림 규칙이 바뀐 옛 기록)은 뺍니다. */
export function deployDiff(cur: Deployment, prev: Deployment): string[] {
  const out: string[] = [];
  for (const k of ["server", "ai", "web"] as const) {
    const a = prev[`act_${k}`], b = cur[`act_${k}`];
    if (a && b && a !== b) out.push(`${k} ${sha7(a)}→${sha7(b)}`);
  }
  const pc = prev.config, cc = cur.config;
  if (!pc || !cc) return out;
  if (pc.fakes.join() !== cc.fakes.join()) out.push(`가짜 ${pc.fakes.join(",") || "없음"}→${cc.fakes.join(",") || "없음"}`);
  const a = new Map(cfgRows(pc)), b = new Map(cfgRows(cc));
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k);
    if (x === y || (x?.startsWith("sha256:") !== y?.startsWith("sha256:") && x !== undefined && y !== undefined)) continue;
    out.push(y === undefined ? `${k} 뺌` : x === undefined ? `${k}=${y}` : `${k} ${x}→${y}`);
  }
  for (const k of new Set([...Object.keys(pc.secrets ?? {}), ...Object.keys(cc.secrets ?? {})]))
    if (pc.secrets?.[k] !== cc.secrets?.[k]) out.push(`${k} 바뀜`);
  if (pc.compose && cc.compose && pc.compose !== cc.compose) out.push("compose.yml 바뀜");
  return out;
}

/** 끝난 실행 최근 N건 — 왼쪽이 오래된 것. 결과가 두 번 이상 뒤집히면 「흔들림」.
 *  배포가 바뀌는 자리에 틈을 둡니다. `deployment` 를 주면 통과 수는 그 배포 것만 세고, 다른 배포 칸은 흐립니다. */
export function History({ items, current, deployment, onOpen, className, bare }: {
  items: QaHistory[]; current?: string; deployment?: string | null; onOpen?: (id: string) => void; className?: string;
  /** 막대만(카드는 마지막 결과를 따로 적습니다) */ bare?: boolean;
}) {
  if (!items.length) return null;
  const seq = [...items].reverse();
  const mine = deployment ? seq.filter((r) => r.deploymentId === deployment) : seq;
  const pass = mine.filter((r) => r.state === "pass").length;
  const flips = seq.slice(1).filter((r, i) => r.state !== seq[i].state).length;
  const walls = seq.map((r) => r.wallMs).filter((w): w is number => w != null).sort((a, b) => a - b);
  const med = walls.length ? walls[Math.floor(walls.length / 2)] : null;
  return (
    <span className={cn("num inline-flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap text-[11.5px] text-dim", className)}>
      <span className="inline-flex items-center gap-[2px]" aria-label={`최근 ${seq.length}건 · ${deployment ? "지금 배포 " : ""}${mine.length}건 중 통과 ${pass}`}>
        {seq.map((r, i) => {
          const cls = cn("block w-1.5 rounded-[1px]", r.fakes.length ? "h-1.5" : "h-2.5", r.state === "pass" ? (r.flaky ? "bg-[color:var(--lab-warn)]" : "bg-[color:var(--lab-ok)]") : "bg-[color:var(--lab-bad)]",
            i > 0 && seq[i - 1].deploymentId !== r.deploymentId && "ml-1.5",
            deployment && r.deploymentId !== deployment && "opacity-40",
            r.id === current && "outline outline-1 outline-offset-1 outline-ink");
          const title = `${r.id} ${r.state}${r.flaky ? ` · 재시도 ${r.flaky}` : ""}${r.fakes.length ? ` · 가짜 ${r.fakes.join(",")}` : ""} · ${r.deploymentId ?? "배포 없음"}`;
          return onOpen
            ? <button key={r.id} type="button" data-tip={title} onClick={(e) => { e.stopPropagation(); onOpen(r.id); }} className={cn(cls, "cursor-pointer")} />
            : <span key={r.id} data-tip={title} className={cls} />;
        })}
      </span>
      {!bare && mine.length > 0 && <span data-tip={deployment ? `지금 배포 ${deployment}` : undefined}>{pass}/{mine.length}</span>}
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

/** 판정의 모양. 색이 아니라 **모양**으로 가릅니다 — 신호색은 결과(통과·실패) 전용입니다.
 *  ● 틀리면 멈춤 · ◐ expect.soft(판정하고 계속, 틀리면 실행은 실패) · ○ 기록만 */
type Kind = "gate" | "record" | "note";
function Node({ kind }: { kind: Kind }) {
  const base = "relative z-[1] mt-[5px] size-2.5 shrink-0 rounded-full";
  if (kind === "gate") return <span aria-hidden className={cn(base, "bg-body")} />;
  if (kind === "record") return <span aria-hidden className={cn(base, "border-[1.5px] border-body bg-[linear-gradient(90deg,var(--lab-body)_50%,var(--lab-panel)_50%)]")} />;
  return <span aria-hidden className={cn(base, "border-[1.5px] border-dashed border-body bg-panel")} />;
}

const KIND_LABEL: [Kind, string][] = [["gate", "멈춤"], ["record", "판정·계속"], ["note", "기록"]];
export function Legend({ kinds }: { kinds: Set<string> }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-faint">
      {KIND_LABEL.filter(([k]) => kinds.has(k)).map(([k, l]) => <span key={k} className="inline-flex items-center gap-1.5"><Node kind={k} /> {l}</span>)}
      <span className="inline-flex items-center gap-1"><Check className="size-3.5 text-[color:var(--lab-ok)]" />
        <X className="-ml-1 size-3.5 text-[color:var(--lab-bad)]" /> 지난 실행</span>
    </div>
  );
}

type StepLast = Map<string, { status: string; ms: number | null }>;

function Lane({ test, last, compact }: { test: FlowTest; last: StepLast; compact?: boolean }) {
  const self = last.get(test.id);
  return (
    <li className="border-t border-line">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 py-1.5">
        <span className="min-w-0 flex-1 text-[13px] font-medium text-ink">{test.title}</span>
        <Accounts list={test.accounts} />
        {self && <span className="num inline-flex items-center gap-1 text-[11.5px] text-faint"><Mark status={self.status} />{fmtDur(self.ms)}</span>}
      </div>
      <ol className="relative pb-1.5 before:absolute before:top-2 before:bottom-3 before:left-[4.5px] before:w-px before:bg-line">
        {test.steps.map((s, i) => {
          const r = last.get(s.id);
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
  // 서버가 지난 실행 단계에 스펙 id 를 key 로 붙여 줍니다(옛 실행은 제목으로 맞춘 id).
  for (const s of entry.last?.steps ?? []) if (s.key) last.set(s.key, { status: s.status, ms: s.ms });
  // 같은 이름의 판정이 여럿(db-closed:F1 · db-tasks:F1 …, 노트마다 transcript:…)이면 하나라도 fail 이면 fail.
  const check = (name: string) => {
    const cs = entry.last?.checks.filter((c) => c.name === name || c.name.startsWith(`${name}:`) || c.name.startsWith(`${name}-`)) ?? [];
    return cs.find((c) => c.verdict === "fail") ?? cs.find((c) => c.verdict === "pass") ?? cs[0];
  };
  return (
    <div role="group" aria-label={`조합 ${entry.label} 의 흐름`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="text-[14px] font-semibold text-ink" data-tip={entry.name}>{entry.label}</span>
        <span className="text-[12px] text-dim">
          {entry.desc}{entry.estimateMs ? <span className="num"> · 약 {fmtDur(entry.estimateMs)}</span> : null}
        </span>
        {entry.last && <span className="num inline-flex items-center gap-1 text-[12px] text-faint"><Mark status={entry.last.status} />
          <When iso={entry.last.at} /> · {fmtDur(entry.last.wallMs)}</span>}
      </div>
      {!compact && <Legend kinds={new Set([...entry.tests.flatMap((t) => t.steps.map((s) => s.kind)), ...entry.post.map((p) => p.kind)])} />}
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
 * 조합 고르기. 라디오라 화살표 키로 옮겨 다닙니다. 카드에는 지금 기간의 마지막 결과(확정 인프라는 빼고, 있으면 그 수만).
 * 「흐름」은 그 조합의 흐름도를 `?flow=` 로 펴고 접습니다. 마우스를 올리면 미리 봅니다(`onPreview`).
 */
export function ComboCards({ combos, value, onChange, deployment, flow, onFlow, onPreview }: {
  combos: ComboEntry[]; value: string; onChange: (name: string) => void; deployment?: string | null;
  flow?: string; onFlow?: (name: string) => void; onPreview?: (name: string | null) => void;
}) {
  return (
    <div role="radiogroup" aria-label="조합" className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1.5">
      {combos.map((c) => {
        const on = c.name === value;
        return (
          <label key={c.name} onMouseEnter={() => onPreview?.(c.name)}
            className={cn("flex cursor-pointer flex-col gap-0.5 rounded-[6px] border px-2.5 py-1.5 transition-colors",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[color:var(--lab-accent)]",
              on ? "border-body bg-secondary" : "border-line hover:bg-secondary/50")}>
            <input type="radio" name="qa-combo" value={c.name} checked={on} className="sr-only"
              onChange={() => onChange(c.name)} />
            <span className="flex items-baseline gap-2">
              <span className={cn("min-w-0 flex-1 truncate text-[13.5px] font-semibold", on ? "text-ink" : "text-body")} data-tip={c.name}>{c.label}</span>
              {onFlow && (
                <button type="button" aria-label={`${c.label} 흐름`} aria-pressed={flow === c.name}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); onFlow(c.name); }}
                  className={cn("shrink-0 cursor-pointer rounded-[4px] px-1 text-[11.5px]", flow === c.name ? "bg-secondary text-ink" : "text-dim hover:text-ink")}>흐름</button>
              )}
            </span>
            <span className="text-[11.5px] text-dim">{c.desc}</span>
            <span className="num text-[11.5px] text-dim">
              {c.history[0] ? <>마지막 <span className={c.history[0].state === "pass" ? "text-ok" : "text-bad"}>{c.history[0].state === "pass" ? "통과" : "실패"}</span></> : "아직 없음"}
              {c.counts.infra > 0 && <span className="whitespace-nowrap"> · 인프라 {c.counts.infra}</span>}
            </span>
            <History items={c.history} deployment={deployment} bare />
            {c.needsSet && <span className="num text-[11.5px] text-warn">세트 {c.needsSet}</span>}
          </label>
        );
      })}
    </div>
  );
}
