import * as React from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogPane, type Line } from "@/components/LogPane";
import { ComboCards, ConfigTable, FlowDiagram, Shas, fmtDur, sha7 } from "@/components/Flow";
import { kst, kstLog, kstText, lineTime } from "@/lib/time";
import { CopyButton, Id, When } from "@/components/Id";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetQaCatalogQueryKey, useGetIdentSuspense, useGetQaCatalog, useGetQaCatalogSuspense, useGetQaFile,
  useGetQaRunSound, useGetQaRunSuspense, useGetQaSuspense,
} from "@/api/gen";
import {
  encPath, qaFile, type ComboEntry, type Deployment, type Qa, type QaFile, type QaHistory, type QaQuery, type QaRun, type QaRunDetail, type QaStep, type VendorUsage,
} from "@/lib/api";
import { identColor, speakerColor, sonioxColor } from "@/lib/palette";
import type { Env } from "@/lib/lab";
import { cn } from "@/lib/utils";
import { replaceQuery } from "@/lib/route";

const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const envName = (n: number | null) => n === null ? null : `env-${String(n).padStart(3, "0")}`;
const dur = (ms: number | null) => ms === null ? "—" : `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`;

const STATE: Record<QaRun["state"], { t: string; c: string }> = {
  pass: { t: "통과", c: "text-ok" }, fail: { t: "실패", c: "text-bad" },
  running: { t: "도는 중", c: "text-warn" }, starting: { t: "seed", c: "text-warn" },
  cut: { t: "끊김", c: "text-faint" }, cancelled: { t: "취소", c: "text-faint" },
};
/** 규칙 딱지의 색. 제품 실패(product/·unknown·분류 없음)만 강조색, 인프라·테스트·업체는 흐린 글자입니다. */
const notProduct = (rule?: string | null) => !!rule && /^(infra|test|vendor)\//.test(rule);
const ruleTone = (rule?: string | null) => notProduct(rule) ? "text-dim" : "text-bad";
/** 확정 인프라로 실패한 실행은 「인프라」. 추정 인프라·테스트·업체 실패는 「실패」로 세되 제품 실패의 빨강 대신 주의색입니다 —
 *  흰 글자는 실패로 안 읽힌다(2026-09-26 사용자). */
const stateOf = (r: QaRun) => r.infra && r.state === "fail" ? { t: "인프라", c: "text-dim" }
  : r.state === "fail" && notProduct(r.cause) ? { t: "실패", c: "text-warn" } : STATE[r.state];

function CheckFail({ r, name, v }: { r: QaRun; name: string; v: string | null }) {
  if (v !== "fail") return null;
  return <span className={r.state === "pass" ? "text-warn" : "text-bad"}>{name} 판정 ✗</span>;
}

export function Result({ r }: { r: QaRun }) {
  const s = stateOf(r);
  return (
    <span className="num flex min-w-0 flex-wrap items-baseline gap-x-2.5 text-[12px]">
      <span className={cn("font-sans text-[12.5px] font-medium", s.c)}>{s.t}</span>
      {r.passed !== null && (
        <span className="text-dim">테스트 {r.passed + (r.failed ?? 0) + (r.flaky ?? 0)}개
          {!!r.failed && <span className={r.infra || notProduct(r.cause) ? undefined : "text-bad"}> · {r.failed}개 깨짐</span>}</span>
      )}
      <CheckFail r={r} name="전사" v={r.transcript} />
      <CheckFail r={r} name="채팅" v={r.chat} />
      {r.observations && <span className="text-warn">관찰 {r.observations}</span>}
    </span>
  );
}

const ALL = "__all";
function Filter({ value, onChange, label, items }: {
  value?: string; onChange: (v: unknown) => void; label: string; items: [string, string][];
}) {
  const names = new Map(items);
  return (
    <Select value={value ?? ALL} onValueChange={onChange}>
      <SelectTrigger className="h-7 max-w-[150px] text-[12px]" aria-label={`${label} 거르기`}>
        <SelectValue>{(v: string) => v === ALL ? label : names.get(v) ?? v}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label} 전체</SelectItem>
        {items.map(([v, t]) => <SelectItem key={v} value={v}>{t}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** 1 … 4 5 6 … 12 — 처음·끝·현재 앞뒤 하나. 하나만 빠지는 틈은 번호로 메웁니다. */
function pageList(cur: number, n: number): (number | null)[] {
  const keep = [...new Set([1, cur - 1, cur, cur + 1, n])].filter((p) => p >= 1 && p <= n).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  let prev = 0;
  for (const p of keep) {
    if (p - prev === 2) out.push(prev + 1);
    else if (p - prev > 2) out.push(null);
    out.push(p);
    prev = p;
  }
  return out;
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  return (
    <nav className="flex items-center gap-1" aria-label="쪽">
      <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>이전</Button>
      {pageList(page, pages).map((p, i) => p === null
        ? <span key={`gap${i}`} className="px-1.5 text-[12px] text-faint">…</span>
        : <Button key={p} size="sm" variant={p === page ? "secondary" : "ghost"} className="num min-w-8"
            aria-current={p === page ? "page" : undefined} onClick={() => onPage(p)}>{p}</Button>)}
      <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>다음</Button>
    </nav>
  );
}

/** 조합의 화면 이름(qa/run.sh COMBOS 넷째 칸). 값(smoke 등)은 인자·주소·DB 에만 씁니다. */
function useComboLabel() {
  const { data: labels } = useGetQaCatalog(undefined, { query: { select: (c) => new Map(c.combos.map((x) => [x.name, x.label])) } });
  return (r: { combo: string | null; specs: string[] }) => r.combo ? labels?.get(r.combo) ?? r.combo
    : r.specs.map((s) => s.replace(/^tests\/|\.spec\.ts$/g, "")).join(" + ") || "—";
}
const EnvName = ({ slot, className }: { slot: number; className?: string }) =>
  <span className={cn("num", className)} style={{ color: identColor(`env-00${slot}`) }}>{envName(slot)}</span>;

// 실행 열은 RUN ID 16자가 안 잘리는 폭입니다. SHA 는 줄에 두지 않고 뒤처졌을 때 비고 하나로 말합니다.
// 줄마다 따로 그리는 grid 라 auto 칸은 줄마다 폭이 달라집니다 — 머리와 맞추려면 전부 고정 폭이어야 합니다.
const COLS = "grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[84px_150px_minmax(0,1fr)_120px_210px_56px]";

/** 기록 한 줄. 줄 전체가 열기이고, 식별자는 따로 누르면 복사, 규칙 딱지는 그 원인으로 거르기입니다. */
function RunRow({ r, onOpen, onCause }: { r: QaRun; onOpen: (id: string) => void; onCause?: (rule: string) => void }) {
  const comboOf = useComboLabel();
  const failed = r.state === "fail" || r.state === "cut";
  return (
    <div role="link" tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r.id); }}
      aria-label={`${r.id} ${stateOf(r).t}`}
      className={cn("grid cursor-pointer items-center gap-x-3 gap-y-0.5 px-3 py-1.5 transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50 focus-visible:outline-none", COLS)}>
      <span className="num hidden flex-col text-[12px] md:flex">
        <span className="text-dim"><When iso={r.at} /></span>
        <span className="whitespace-nowrap text-[11.5px]"><EnvName slot={r.slot} />{!r.currentPeriod && <span className="text-faint"> · 지난</span>}</span>
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-baseline gap-2 text-[12.5px]">
          <Id id={r.id} className="text-body" />
          <span className="truncate text-dim md:hidden" data-tip={r.combo ?? r.specs.join(" ")}>{comboOf(r)}</span>
        </span>
        <span className="truncate text-[11.5px] text-faint">
          <EnvName slot={r.slot} className="md:hidden" />{!r.currentPeriod && <span className="md:hidden"> · 지난</span>}
          <span className="mr-1.5 md:hidden" />
          <span className="mr-1.5 hidden text-dim md:inline" data-tip={r.combo ?? r.specs.join(" ")}>{comboOf(r)}</span>
          {r.actor ?? "—"}{r.source === "cli" && " · 터미널"}
        </span>
      </span>
      <span className="num col-start-2 row-start-1 flex flex-col items-end self-start text-[11.5px] text-faint md:hidden">
        <span className="text-dim"><When iso={r.at} /></span>{dur(r.wallMs ?? r.ms)}
      </span>
      <span className="col-span-full flex min-w-0 flex-col gap-0.5 md:col-span-1">
        <Result r={r} />
        {failed && (r.cause || r.failedStep) && (
          <span className="flex min-w-0 items-baseline gap-2 text-[11.5px]">
            {r.cause && (
              <button type="button" data-rule={r.cause} aria-label={`원인 ${r.cause} 거르기`}
                onClick={(e) => { e.stopPropagation(); onCause?.(r.cause!); }}
                className={cn("num shrink-0 cursor-pointer rounded-[3px] px-1 ring-1 ring-inset ring-line hover:text-ink", ruleTone(r.cause))}>{r.cause}{r.sure === "추정" ? " 추정" : ""}</button>
            )}
            {r.ref && <span className="num shrink-0 text-dim">#{r.ref}</span>}
            <span className="min-w-0 truncate text-dim" data-tip={r.line ?? r.failedStep ?? undefined}>{r.line ?? r.failedStep}</span>
          </span>
        )}
      </span>
      <span className="num col-span-full flex flex-wrap gap-x-2 text-[11.5px] text-dim max-md:empty:hidden md:col-span-1 md:flex-col md:items-end">
        {r.tags.map((t) => <span key={t} className="max-w-full truncate whitespace-nowrap" data-tip={t}>{t}</span>)}
        {r.depStatus === "failed" && <span>실패 배포</span>}
      </span>
      <span className="num hidden flex-col text-[11.5px] text-dim md:flex" data-tip={r.cost ? usageTip(r.cost) : "사용량 기록 전 실행"}>
        {r.cost ? costLines(r.cost).map(([k, v]) => <span key={k} className="whitespace-nowrap"><span className="text-faint">{k}:</span> {v}</span>) : <span className="text-faint">—</span>}
      </span>
      <span className="num hidden text-right text-[12px] text-faint md:block">{dur(r.wallMs ?? r.ms)}</span>
    </div>
  );
}

function RunTable({ runs, onOpen, onCause, footer }: { runs: QaRun[]; onOpen: (id: string) => void; onCause?: (rule: string) => void; footer?: React.ReactNode }) {
  return (
    <div className="border-y border-line">
      <div className={cn("hidden gap-3 border-b border-line-soft px-3 py-1.5 md:grid", COLS)}>
        <span className="tag">시작</span><span className="tag">실행 · 조합</span>
        <span className="tag">결과 · 원인</span><span className="tag text-right">비고</span><span className="tag text-right">업체 요금</span><span className="tag text-right">걸린 시간</span>
      </div>
      <div className="divide-y divide-line-soft">
        {runs.map((r) => <RunRow key={r.id} r={r} onOpen={onOpen} onCause={onCause} />)}
      </div>
      {footer}
    </div>
  );
}

function EnvDeploy({ env }: { env?: Env }) {
  const d = env?.deployment;
  if (!env) return null;
  if (!d) return <span className="num text-[12px] text-faint">—</span>;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="num flex items-baseline gap-2 text-[12px]">
        <Id id={d.id} className="text-body" />
        <span className={d.status === "failed" ? "text-bad" : "text-faint"}>{d.status === "failed" ? "실패" : d.action} · <When iso={d.started_at} /></span>
      </span>
      <Shas sha={{ server: d.act_server, ai: d.act_ai, web: d.act_web }} />
    </span>
  );
}

/** 도는 것과 대기열. 관제가 띄운 것·대기 중인 것은 여기서 취소합니다. */
function Active({ qa, onCancel, onOpen }: { qa: Qa; onCancel: (id: string, queued: boolean) => void; onOpen: (id: string) => void }) {
  const comboOf = useComboLabel();
  if (!qa.running.length && !qa.queue.length) return null;
  return (
    <section aria-label="도는 중 · 대기" className="flex flex-col">
      <div className="flex items-baseline gap-2 pb-1.5">
        <h2 className="text-[13px] font-semibold text-ink">도는 중</h2>
        <span className="num text-[12px] text-faint">{qa.running.length}/{qa.max}{qa.queue.length ? ` · 대기 ${qa.queue.length}` : ""}</span>
      </div>
      <ul className="divide-y divide-line-soft border-y border-line">
        {qa.running.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-[12.5px]">
            <span className="w-12 text-warn">{r.state === "starting" ? "seed" : "도는 중"}</span>
            <EnvName slot={r.slot} />
            <span className="text-body">{comboOf({ combo: r.combo, specs: [] })}</span>
            <Id id={r.runId ?? r.id} className="text-dim" />
            <span className="num text-faint">{r.actor}{r.source === "cli" && " · 터미널"} · {dur(Date.now() - r.at)}</span>
            <span className="flex-1" />
            {r.runId && <Button size="xs" variant="ghost" onClick={() => onOpen(r.runId!)}>열기</Button>}
            {r.jobId
              ? <Button size="xs" variant="ghost" onClick={() => onCancel(r.runId ?? r.id, false)}>취소</Button>
              : <span className="text-[11.5px] text-faint">터미널</span>}
          </li>
        ))}
        {qa.queue.map((q) => (
          <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-[12.5px]">
            <span className="num w-12 text-dim">대기 {q.position}</span>
            <EnvName slot={q.slot} />
            <span className="text-body">{comboOf({ combo: q.combo, specs: [] })}</span>
            <Id id={q.id} className="text-dim" />
            <span className="num text-faint">{q.actor ?? "—"} · <When iso={q.queued_at} /></span>
            <span className="flex-1" />
            <Button size="xs" variant="ghost" onClick={() => onCancel(q.id, true)}>빼기</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const canHover = () => typeof matchMedia === "function" && matchMedia("(hover: hover)").matches;

export function QaView({
  envs, qa, cause, flow, onCause, onFlow, onRun, onCancel, onOpen,
}: {
  envs: Env[]; qa: Qa | null; cause?: string; flow?: string;
  onCause: (rule: string | undefined) => void; onFlow: (name: string | undefined) => void;
  onRun: (slot: number, entry: ComboEntry) => void; onCancel: (id: string, queued: boolean) => void; onOpen: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [slot, setSlotNow] = React.useState<string>(() => { const e = new URLSearchParams(location.search).get("env"); return e ? `env-${e.padStart(3, "0")}` : ""; });
  const setSlot = (v: string) => React.startTransition(() => { setSlotNow(v); setPage(1); });
  const running = qa?.running ?? [];
  const busy = running.length + (qa?.queue.length ?? 0) > 0;
  const runSig = running.map((r) => r.id).join();
  // 끝나면 지난 실행 겹침·예상 시간이 바뀝니다.
  React.useEffect(() => { qc.invalidateQueries({ queryKey: getGetQaCatalogQueryKey() }); }, [runSig, qc]);
  const env = envs.find((e) => e.name === slot);
  // 카드의 수·막대는 이 환경의 지금 기간만(다시 띄우면 비어서 시작). 예상 시간은 서버가 전체에서 냅니다.
  const { data: cat } = useGetQaCatalogSuspense(env ? { slot: env.slot } : undefined);
  // 단계 0개(explore 같은 터미널 도우미)는 관제에서 돌릴 게 없습니다.
  const catalog = React.useMemo(() => cat.combos.filter((x) => x.tests.some((t) => t.steps.length)), [cat]);
  const [picked, setCombo] = React.useState<string>("");
  const combo = picked || catalog[0]?.name || "";
  React.useEffect(() => { if (!slot && envs[0]) setSlotNow(envs[0].name); }, [envs, slot]);

  // 결과·조합·실행자·쪽은 주소 query 에 둡니다(replaceState — 히스토리를 안 쌓습니다). 원인·흐름은 이동이라 App 이 push 합니다.
  const [filter, setFilter] = React.useState<QaQuery>(() => {
    const q = new URLSearchParams(location.search);
    return { state: (q.get("state") as QaQuery["state"]) ?? undefined, combo: q.get("combo") ?? undefined, actor: q.get("actor") ?? undefined };
  });
  const [page, setPage] = React.useState(() => Math.max(1, Number(new URLSearchParams(location.search).get("page")) || 1));
  React.useEffect(() => {
    if (location.pathname === "/qa") replaceQuery({ ...filter, page: page > 1 ? String(page) : undefined, env: slot.replace(/^env-0*/, "") || undefined });
  }, [filter, page, slot]);
  // 기록은 전부 보입니다. 기간으로 나누는 것은 위 조합 카드의 수뿐입니다.
  const { data: list } = useGetQaSuspense({ ...filter, cause, page }, { query: { refetchInterval: 4000 } });
  React.useEffect(() => { if (list.page !== page) setPage(list.page); }, [list.page, page]);
  const pick = (k: keyof QaQuery) => (v: unknown) => React.startTransition(() => {
    setFilter((f) => ({ ...f, [k]: v === ALL ? undefined : String(v) }));
    setPage(1);
  });
  const goPage = (n: number) => React.startTransition(() => setPage(n));
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  const byName = (n?: string | null) => catalog.find((c) => c.name === n);
  const entry = byName(combo);
  const fixed = byName(flow);
  // 마우스를 올린 카드의 흐름을 목록 위에 겹쳐 미리 봅니다. 눌러서 고정한 것(?flow=)은 아래 칸에 있습니다.
  const [preview, setPreview] = React.useState<string | null>(null);
  const peek = preview && preview !== flow ? byName(preview) : undefined;

  return (
    <div className="thin-scroll min-h-0 overflow-y-auto">
      <header className="flex h-12 items-center border-b border-line px-4 md:px-5">
        <h1 className="text-[17px] font-semibold text-ink">QA</h1>
      </header>

      <div className="flex max-w-[1280px] flex-col gap-6 px-4 py-4 md:px-5">
        <section aria-label="실행" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
            <label className="flex flex-col gap-1">
              <span className="tag">환경</span>
              <Select value={slot} onValueChange={(v) => setSlot(String(v))}>
                <SelectTrigger className="h-8 min-w-[110px] font-mono" aria-label="환경"><SelectValue placeholder="없음" /></SelectTrigger>
                <SelectContent>
                  {envs.map((e) => <SelectItem key={e.slot} value={e.name}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="tag">배포</span>
              <EnvDeploy env={env} />
            </div>
            {/* 실패 배포여도 돌립니다 — 사전 점검(pf:deploy)이 막고 그 실행이 RUN id·infra/preflight 로 기록에 남습니다. */}
            <Button disabled={!env || !entry} onClick={() => env && entry && onRun(env.slot, entry)}>
              {busy ? "대기열에 넣기" : "실행"}
            </Button>
          </div>
          {env?.deployment?.status === "failed" && (
            <p role="alert" className="text-[12.5px] text-bad">배포 실패 · {env.deployment.note}</p>
          )}
          <div className="relative" onMouseLeave={() => setPreview(null)}>
            <ComboCards combos={catalog} value={combo} onChange={setCombo} deployment={env?.deployment?.id}
              flow={flow} onFlow={(n) => onFlow(n === flow ? undefined : n)} onPreview={(n) => canHover() && setPreview(n)} />
            {peek && (
              <div className="pointer-events-none absolute inset-x-0 top-full z-20 mt-1 max-h-[60vh] overflow-hidden rounded-[6px] border border-line bg-panel px-4 py-3 shadow-lg">
                <FlowDiagram entry={peek} />
              </div>
            )}
          </div>
          {fixed && (
            <section aria-label="흐름" className="flex flex-col gap-2 border-y border-line py-3">
              <div className="flex items-center justify-end">
                <Button size="icon-sm" variant="ghost" aria-label="흐름 닫기" onClick={() => onFlow(undefined)}><X /></Button>
              </div>
              <FlowDiagram entry={fixed} />
            </section>
          )}
        </section>

        {qa && <Active qa={qa} onCancel={onCancel} onOpen={onOpen} />}

        <section className="flex flex-col" aria-label="기록">
          <div className="flex flex-wrap items-center gap-2 pb-1.5">
            <h2 className="text-[13px] font-semibold text-ink">기록</h2>
            <span className="num text-[12px] text-faint">{list.matched}{list.matched !== list.total && ` / ${list.total}`}</span>
            {cause && (
              <button type="button" onClick={() => onCause(undefined)} aria-label={`원인 ${cause} 거르기 끄기`}
                className={cn("num inline-flex cursor-pointer items-center gap-1 rounded-[3px] px-1 text-[12px] ring-1 ring-inset ring-line hover:text-ink", ruleTone(cause))}>
                {cause}<X className="size-3" />
              </button>
            )}
            <span className="flex-1" />
            <Filter value={filter.state} onChange={pick("state")} label="결과"
              items={[["pass", "통과"], ["fail", "실패"], ["cut", "끊김"], ["cancelled", "취소"]]} />
            <Filter value={filter.combo} onChange={pick("combo")} label="조합"
              items={catalog.map((c) => [c.name, c.label])} />
            <Filter value={filter.actor} onChange={pick("actor")} label="실행자"
              items={list.actors.map((a) => [a, a])} />
          </div>
          {!list.runs.length ? (
            <p className="py-2 text-[12.5px] text-faint">없음</p>
          ) : (
            <RunTable runs={list.runs} onOpen={onOpen} onCause={(c) => onCause(c)} footer={list.pages > 1 && (
              <div className="flex justify-center border-t border-line-soft px-3 py-1.5">
                <Pager page={list.page} pages={list.pages} onPage={goPage} />
              </div>
            )} />
          )}
        </section>
      </div>
    </div>
  );
}

// ── 실행 상세 ────────────────────────────────────────────────────────────────

type Tab = "summary" | "shots" | "video" | "logs" | "files";
const LOGS = ["logs/server.log", "logs/ai.log", "logs/web.log", "stdout.log", "db.txt", "events.jsonl"];
const WIN = "__window";

/** report.py 의 digest.json 중 화면이 읽는 것. 모양은 qa/report.py `digest()` 가 정본입니다. */
type Digest = {
  state?: string; cause?: string | null; sure?: string | null; ref?: string | null; tags?: string[]; ms?: number | null;
  groups?: { rule: string; sure: string; key: string; refs: string[]; line: string; skip?: boolean }[];
  units?: Record<string, { rule: string; sure: string; kind: string; line: string; hist?: string; md: string }>;
  checks?: { name: string; verdict: string }[];
  obs?: { id: string; text: string; streak: number }[];
  usage?: VendorUsage | null;
};

/** 업체별 「요금 / 양」. 기록 표와 실행 상세가 같이 씁니다. 못 쟀으면 「측정 안 됨」, 안 썼으면 「안 씀」. */
function costLines(u: VendorUsage): [string, string][] {
  const min = (s: number) => `${(s / 60).toFixed(1)}분`;
  const tok = u.llm.models.reduce((a, m) => a + m.input + m.cache_read + m.cache_write + m.output, 0);
  return [
    ["pyannote", u.pyannote.sec == null ? "측정 안 됨" : !u.pyannote.jobs ? "안 씀" : `${u.pyannote.eur != null ? `€${u.pyannote.eur.toFixed(4)}` : "단가 미정"} / ${min(u.pyannote.sec)}`],
    ["soniox", u.soniox.sec == null ? "측정 안 됨" : !u.soniox.sessions ? "안 씀" : `${u.soniox.usd != null ? `$${u.soniox.usd.toFixed(4)}` : "단가 미정"} / ${min(u.soniox.sec)}`],
    ["openrouter", u.llm.models.length ? `${u.llm.usd != null ? `$${u.llm.usd.toFixed(4)}` : "단가 미정"} / ${tok.toLocaleString()} 토큰` : u.llm.why ? "측정 안 됨" : "안 씀"],
  ];
}
function usageTip(u: VendorUsage) {
  return [
    ...(u.soniox.why ? [`Soniox — ${u.soniox.why}`] : []), ...(u.pyannote.why ? [`pyannote — ${u.pyannote.why}`] : []), ...(u.llm.why ? [`LLM — ${u.llm.why}`] : []),
    ...u.llm.models.map((m) => `${m.model} 호출 ${m.calls} · 입력 ${m.input.toLocaleString()} · 출력 ${m.output.toLocaleString()}${m.usd != null ? ` · $${m.usd.toFixed(4)}` : " · 단가 미정"}`),
    `pyannote ${u.pyannote.model} · 단가 qa/prices.json · ${u.checked ?? "?"}`,
  ].join("\n");
}
function UsageChip({ u }: { u?: VendorUsage | null }) {
  if (!u) return null;
  return <span className="cursor-help" data-tip={usageTip(u)}>{costLines(u).map(([k, v]) => `${k}: ${v}`).join(" · ")}</span>;
}
/** digest md 의 한 칸(`증거  …` 과 그 밑 6칸 들여쓴 줄들). */
function mdField(md: string, name: string): string[] {
  const out: string[] = [];
  let on = false;
  for (const l of md.split("\n")) {
    if (l.startsWith(`${name}  `)) { on = true; out.push(l.slice(name.length).trim()); continue; }
    if (on && /^ {6}\S/.test(l)) { out.push(l.trim()); continue; }
    if (on) break;
  }
  return out;
}
/** 꼬리말 `open=` 의 출처 — 링크 복사도 report.py 와 같은 주소를 씁니다. */
const openOrigin = (md?: string) => { try { return new URL(/ open=(\S+)/.exec(md ?? "")?.[1] ?? "").origin; } catch { return location.origin; } };

const SVC = ["server", "ai", "web"] as const;
const STEP: Record<string, string> = { passed: "통과", failed: "실패", timedOut: "시간 초과", skipped: "건너뜀", interrupted: "중단" };
const secs = (ms: number | null) => ms == null ? "—" : ms < 10_000 ? `${(ms / 1000).toFixed(1)}초` : `${Math.round(ms / 1000)}초`;
const delta = (d: number) => `기준 대비 ${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d / 1000).toFixed(1)}초`;
const bad = (s: { status: string }) => s.status !== "passed" && s.status !== "skipped";
/** Playwright 가 테스트 폴더 이름을 만드는 방식에 가깝게 — 테스트의 trace·실패 캡처(`pw/<폴더>/…`)를 붙일 때만 씁니다. */
const slugHas = (path: string, test: string) => path.replace(/-/g, " ").includes(test.slice(0, 12).replace(/-/g, " "));
const idOf = (s: QaStep) => s.step_id ?? s.key ?? `${s.test}#${s.idx}`;

/** 캡처 순서(단계 id 순). `steps/F1.8-이름.png` → F·1·8, 실패 캡처 `steps/F1-실패-A.png` 는 그 테스트 끝. 옛 이름은 뒤에 경로 순. */
function shotKey(path: string): [string, number, number, string] {
  const m = /^steps\/([A-Z])(\d+)(?:\.(\d+))?-/.exec(path);
  return m ? [m[1], Number(m[2]), m[3] ? Number(m[3]) : 999, path] : ["~", 0, 0, path];
}
const byShot = (a: QaFile, b: QaFile) => {
  const x = shotKey(a.path), y = shotKey(b.path);
  return x[0].localeCompare(y[0]) || x[1] - y[1] || x[2] - y[2] || x[3].localeCompare(y[3]);
};
const isShot = (f: QaFile) => /\.png$/.test(f.path) && (f.path.startsWith("steps/") || /test-failed/.test(f.path));

/** 원인 카드 — 묶음마다 하나. 규칙 id · 확정/추정 · 새/알려진 · 단계 ref · 한 줄 · 증거(파일:줄). 복사는 식별자와 명령만. */
function CauseCard({ run, g, u, onAt }: {
  run: QaRunDetail; g: NonNullable<Digest["groups"]>[number]; u?: NonNullable<Digest["units"]>[string]; onAt: (ref: string) => void;
}) {
  const ref = g.refs[0];
  const ev = u ? mdField(u.md, "증거") : [];
  return (
    <article data-cause={g.rule} className="flex min-w-0 flex-col gap-1 border-l-2 border-line py-0.5 pl-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
        <span className={cn("num font-medium", ruleTone(g.rule))}>{g.rule}</span>
        <span className="text-dim">{g.sure}</span>
        {u?.hist && <span className="text-dim">{u.hist}</span>}
        {g.refs.map((r) => (
          <button key={r} type="button" onClick={() => onAt(r)} aria-label={r}
            className="num cursor-pointer rounded-[3px] px-1 text-body ring-1 ring-inset ring-line hover:text-ink">{r}</button>
        ))}
        <span className="flex-1" />
        <span className="flex gap-1">
          <CopyButton label="why 복사" text={`heymoa-lab: ./lab qa why ${run.id}#${ref}`} />
          <CopyButton label="링크 복사" text={`${openOrigin(u?.md)}/qa/run/${run.id}?at=${encodeURIComponent(ref)}`} />
        </span>
      </div>
      <p className={cn("break-words text-[13px]", notProduct(g.rule) ? "text-body" : "text-ink")}>{g.line}</p>
      {ev.map((l, i) => (
        <code key={i} data-evidence className="num block break-all text-[11.5px] leading-snug text-dim">{l}</code>
      ))}
    </article>
  );
}

/** 저장된 에러 20줄. */
function ErrorText({ text }: { text: string }) {
  return <pre className="num whitespace-pre-wrap break-words border-l-2 border-[color:var(--lab-bad)] pl-3 text-[12px] leading-relaxed text-body">{text}</pre>;
}

function Summary({ run, dg, onOpen, history, base: baseParam, onBase, at, onAt, onLogs, onShot }: {
  run: QaRunDetail; dg: Digest | null; onOpen: (id: string) => void; history: QaHistory[]; base?: string; onBase: (id: string | undefined) => void;
  at?: string; onAt: (at: string | undefined) => void; onLogs: (at: string) => void; onShot: (path: string) => void;
}) {
  const base = run.baseline;
  // 서버가 두 실행의 단계에 같은 key(step_id, 옛 행은 제목으로 맞춘 id)를 붙입니다 — test+idx 는 단계를 끼우면 어긋납니다.
  const baseStep = new Map((base?.steps ?? []).map((s) => [s.key, s]));
  const tests = [...new Set(run.steps.map((s) => s.test))];
  const changed = base ? SVC.filter((k) => base.sha[k] && run.sha[k] && base.sha[k] !== run.sha[k]) : [];
  // 관찰은 맨 위(사용자 결정 「보고서 맨 위」). digest 의 obs 는 id·연속 횟수가 있습니다.
  type Loose = { verdict: string; summary: Record<string, any> | null };
  const obsCheck = run.checks.find((c) => c.name === "observations") as Loose | undefined;
  const obs: { id?: string; text: string; streak?: number }[] = dg?.obs ?? obsCheck?.summary?.items ?? [];
  const checks = run.checks.filter((c) => c.name !== "observations") as (Loose & { name: string })[];
  const badChecks = checks.filter((c) => c.verdict === "fail");
  const passChecks = checks.filter((c) => c.verdict === "pass").length;
  const groups = dg?.groups ?? [];
  const live = run.state === "running" || run.state === "starting";
  const shotsOf = (s: QaStep) => {
    const id = s.step_id;
    const all = run.files.filter(isShot);
    const own = id ? all.filter((f) => f.path.startsWith(`steps/${id}-`)) : [];
    if (!bad(s)) return own;
    // 실패 캡처: 지금 `steps/F1-실패-A.png`, 옛 실행은 digest 「화면」 칸의 경로와 Playwright `test-failed-N.png`.
    const tid = id?.split(".")[0];
    const screen: string[] = dg?.units?.[id ?? ""] ? mdField(dg.units[id!].md, "화면").join(" ").match(/steps\/\S+\.png/g) ?? [] : [];
    return [...own, ...all.filter((f) => (tid && f.path.startsWith(`steps/${tid}-실패-`)) || screen.includes(f.path)
      || (/test-failed-\d+\.png$/.test(f.path) && slugHas(f.path, s.test)))];
  };
  const testFiles = (t: string) => run.files.filter((f) => /(trace\.zip|error-context\.md)$/.test(f.path) && slugHas(f.path, t));

  return (
    <div className="flex max-w-[1100px] flex-col gap-5">
      {obs.length > 0 && (
        <section aria-label="관찰" className="flex flex-col gap-0.5">
          <h2 className="text-[13px] font-semibold text-warn">관찰 <span className="num font-normal">{obs.length}</span></h2>
          <ul className="flex flex-col gap-0.5 text-[12.5px] text-body">
            {obs.map((o) => (
              <li key={o.id ?? o.text} className="break-words">
                {o.id && <span className="num mr-2 text-dim">{o.id}</span>}{o.text}
                {o.streak && o.streak > 1 ? <span className="num ml-2 text-dim">연속 {o.streak}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.length > 0 ? (
        <section aria-label="원인" className="flex flex-col gap-3">
          {groups.map((g) => <CauseCard key={`${g.rule}${g.key}`} run={run} g={g} u={dg?.units?.[g.refs[0]]} onAt={onAt} />)}
        </section>
      ) : run.state === "pass" ? (
        <p className="num text-[13px] text-body"><span className="font-medium text-ok">통과</span> · 판정 {passChecks}
          {checks.length > passChecks && <span className="text-dim"> · 건너뜀 {checks.length - passChecks}</span>} · {fmtDur(run.wallMs ?? run.ms)}</p>
      ) : live ? null : !dg && run.steps.some(bad) ? (
        <p className="text-[12.5px] text-dim">digest 없음 · <span className="num">./lab qa reclassify {run.id}</span></p>
      ) : null}

      {(badChecks.length > 0 || (passChecks > 0 && run.state !== "pass")) && (
        <section aria-label="판정" className="flex flex-col gap-1 text-[12.5px]">
          {badChecks.map((c) => (
            <div key={c.name} className="num flex flex-wrap items-baseline gap-x-3">
              <span className="text-bad">chk:{c.name}</span>
              {c.summary?.total != null && <span className="text-body">{c.summary.heard}/{c.summary.total} · {Number(c.summary.mean).toFixed(2)} · 화자 틀림 {c.summary.misassigned}/{c.summary.labeled}</span>}
              {c.summary?.line && <span className="font-sans text-body">{String(c.summary.line)}</span>}
              {(c.summary?.reasons ?? []).map((r: string) => <span key={r} className="font-sans text-body">{r}</span>)}
              {c.name === "chat-assignee" && c.summary?.a && <span className="basis-full whitespace-pre-line font-sans text-body">{String(c.summary.a).slice(0, 500)}</span>}
            </div>
          ))}
          {passChecks > 0 && <span className="text-dim">판정 통과 <span className="num">{passChecks}</span></span>}
        </section>
      )}

      {run.steps.length > 0 && <details open className="group flex flex-col">
        <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 pb-1.5 text-[12.5px]">
          <h2 className="inline text-[13px] font-semibold text-ink">단계</h2>
          <span onClick={(e) => e.preventDefault()}>
            <Select value={baseParam ?? AUTO} onValueChange={(v) => onBase(v === AUTO ? undefined : String(v))}>
              <SelectTrigger className="h-7 text-[12px]" aria-label="기준">
                <SelectValue>{(v: string) => v === AUTO ? "기준 직전 통과" : "기준 지정"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>직전 통과</SelectItem>
                {history.filter((h) => h.id !== run.id).map((h) => (
                  <SelectItem key={h.id} value={h.id}><span className="num">{h.id}</span><span className={cn("ml-2 text-[12px]", h.state === "pass" ? "text-dim" : "text-bad")}>{STATE[h.state as QaRun["state"]]?.t ?? h.state}</span>
                    <span className="num ml-2 text-[11.5px] text-faint">{h.slot !== run.slot ? `${envName(h.slot)} · ` : ""}{h.period === run.period ? "같은 기간" : "다른 기간"}</span></SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
          {base ? (
            <span className="text-dim">
              <Id id={base.id} className="text-body" onOpen={() => onOpen(base.id)} />
              <span className="num"> · 전체 {dur(base.wallMs)} → {dur(run.wallMs)}</span>
              {changed.length ? <span className="num"> · {changed.map((k) => `${k} ${sha7(base.sha[k])}→${sha7(run.sha[k])}`).join(" · ")}</span> : <span> · SHA 같음</span>}
            </span>
          ) : <span className="text-dim">기준 없음</span>}
        </summary>
        {(
          <div className="num border-y border-line text-[12.5px]">
            {tests.map((t) => {
              const head = run.steps.find((s) => s.test === t && s.idx === -1);
              const rows = run.steps.filter((s) => s.test === t && s.idx >= 0);
              return (
                <div key={t} className="border-b border-line-soft last:border-b-0">
                  <StepRow runId={run.id} s={head} title={t} head at={at} onAt={onAt} err={head?.error && !rows.some(bad) ? head.error : null}
                    files={head && bad(head) ? testFiles(t) : []} shots={[]} onShot={onShot} onLogs={onLogs} />
                  {rows.map((s) => {
                    const b = baseStep.get(s.key);
                    // 옛 행의 단계 에러는 첫 줄뿐입니다 — 그 테스트의 첫 실패 단계에는 테스트 에러(call log 포함)가 더 길면 그것을.
                    const first = bad(s) && rows.find(bad) === s;
                    const err = first && (head?.error?.length ?? 0) > (s.error?.length ?? 0) ? head!.error! : s.error ?? null;
                    const d = b?.ms != null && s.ms != null ? s.ms - b.ms : null;
                    return <StepRow key={s.idx} runId={run.id} s={s} at={at} onAt={onAt} d={d} slow={d != null && d > 5000 && d > (b!.ms ?? 0) * 0.5}
                      fresh={bad(s) && b?.status === "passed"} err={err} files={bad(s) ? testFiles(t) : []}
                      shots={shotsOf(s)} onShot={onShot} onLogs={onLogs} />;
                  })}
                </div>
              );
            })}
          </div>
        )}
      </details>}
    </div>
  );
}
const AUTO = "__auto";

/** 단계 한 줄. 누르면 `?at=` 로 펼칩니다(replace). 실패 행과 `at` 행은 펼쳐 둡니다 — 에러 20줄·그 단계 캡처·로그 창·trace. */
function StepRow({ runId, s, title, head, at, onAt, d, slow, fresh, err, files, shots, onShot, onLogs }: {
  runId: string; s?: QaStep; title?: string; head?: boolean; at?: string; onAt: (at: string | undefined) => void; d?: number | null; slow?: boolean; fresh?: boolean;
  err: string | null; files: QaFile[]; shots: QaFile[]; onShot: (path: string) => void; onLogs: (id: string) => void;
}) {
  const id = s ? idOf(s) : title!;
  const open = !!s && (at === id || (bad(s) && !head) || (head && at === id));
  const failed = !!s && bad(s);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { if (at === id) ref.current?.scrollIntoView({ block: "nearest" }); }, [at, id]);
  const label = head ? (s?.test ?? title) : s!.title;
  return (
    <div ref={ref} data-step={id} data-open={open ? "" : undefined} className={cn(!head && "border-t border-line-soft")}>
      <button type="button" onClick={() => onAt(at === id ? undefined : id)} aria-expanded={open}
        className={cn("grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 px-0 py-1 text-left hover:bg-secondary/40 sm:grid-cols-[minmax(0,1fr)_64px_56px_136px]",
          head ? "font-sans font-medium text-ink" : "pl-3 font-sans text-body", at === id && "bg-secondary/60")}>
        <span className="min-w-0 break-words">{label}{fresh && <span className="ml-2 text-[12px] text-warn">새 실패</span>}</span>
        <span className={cn("text-right whitespace-nowrap", failed ? "text-bad" : head && s?.status === "passed" ? "text-ok" : "text-faint")}>{s ? STEP[s.status] ?? s.status : ""}</span>
        <span className="col-start-2 text-right whitespace-nowrap text-body sm:col-start-auto">{secs(s?.ms ?? null)}</span>
        <span className={cn("text-right whitespace-nowrap", slow ? "text-warn" : "hidden text-faint sm:inline")}>{d == null ? "" : delta(d)}</span>
      </button>
      {open && (err || shots.length > 0 || files.length > 0 || s?.t0) && (
        <div className="flex flex-col gap-2 pb-2 pl-3">
          {err && <ErrorText text={err} />}
          {shots.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {shots.map((f) => (
                <button key={f.path} type="button" data-shot={f.path} onClick={() => onShot(f.path)} className="flex w-[160px] cursor-zoom-in flex-col gap-0.5 text-left">
                  <img src={qaFile(runId, f.path)} alt={f.path} loading="lazy"
                    className="aspect-video w-[160px] rounded-[3px] border border-line object-cover object-top" />
                  <span className="truncate text-[11px] text-dim">{f.path.replace(/^steps\/|\.png$/g, "")}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-x-3 text-[12px]">
            {s?.t0 && <button type="button" onClick={() => onLogs(id)} className="cursor-pointer text-dim underline decoration-line underline-offset-2 hover:text-ink">로그 창</button>}
            {files.map((f) => (
              <a key={f.path} href={qaFile(runId, f.path)} target="_blank" rel="noreferrer"
                className="text-dim underline decoration-line underline-offset-2 hover:text-ink">{f.path.endsWith("trace.zip") ? "trace" : "error-context"}</a>
            ))}
            {s?.loc && <span className="text-faint">{s.loc}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

/** 영상 아래 소리·전사·화자 줄. `start` 는 영상 0초의 벽시계(ms), `T` 는 지금 영상 초.
 *  소리는 녹음 세션 구간에만 — 세션 started_at 을 벽시계로 놓고, 안은 서버가 capture 자리에 이어 붙인 wav 입니다. */
/** 소켓 하나가 보낸 오디오 프레임(100ms 배치)들의 「프레임 끝 내용이 캡처된 벽시계」. kit 의 audio-frames 에서 뜹니다.
 *  보낸 시각은 메인 스레드가 몰아 보내 0~600ms 흔들립니다(20260926T014013Z) — 「보낸 시각 − 내용 위치」를 앞뒤 15프레임 중앙값으로 폅니다. */
function frameRuns(events: string) {
  const out: { first: number; ends: number[] }[] = [];
  for (const l of events.split("\n")) {
    if (!l.includes('"audio-frames"')) continue;
    try {
      const e = JSON.parse(l); const t = [Date.parse(e.first)];
      for (const g of e.gaps as number[]) t.push(t[t.length - 1] + g);
      const lag = t.map((x, k) => x - 100 * (k + 1));
      const ends = t.map((_, k) => { const w = lag.slice(Math.max(0, k - 15), k + 16).sort((x, y) => x - y); return w[w.length >> 1] + 100 * (k + 1); });
      for (let k = 1; k < ends.length; k++) if (ends[k] < ends[k - 1]) ends[k] = ends[k - 1];
      out.push({ first: t[0], ends });
    } catch { /* 줄 하나 */ }
  }
  return out.sort((x, y) => x.first - y.first);
}
/** 꺾은선 보간. 범위 밖은 기울기 1 로 잇습니다. */
function lerp(xs: number[], ys: number[], v: number) {
  const n = xs.length - 1;
  if (v <= xs[0]) return ys[0] + (v - xs[0]);
  if (v >= xs[n]) return ys[n] + (v - xs[n]);
  let lo = 0, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= v) lo = m; else hi = m; }
  return ys[lo] + ((v - xs[lo]) / ((xs[hi] - xs[lo]) || 1)) * (ys[hi] - ys[lo]);
}
type SoundClock = { exact: boolean; wall: (wavSec: number) => number; wav: (wallMs: number) => number; rate: (wallMs: number) => number };
/** 세션 wav 초 ↔ 벽시계 ms. 캡처가 실시간보다 느려(87~97%, 내용은 빠짐없이 늘어짐 — 원고 대조 평균 0.97) 한 점으로는 못 맞춥니다.
 *  서버 startedAt 은 첫 프레임보다 0.2~0.4초 앞이고, 끝 − 길이는 이 늘어짐 때문에 2~4초 틀립니다(20260926T013011Z) — 프레임 기록이 없으면 startedAt 부터 1배속(추정). */
function soundClock(runs: ReturnType<typeof frameRuns>, x: { startedAt: string; endedAt?: string | null; cap0?: number; rate: number; samples: number; elapsedMs?: number; headMs?: number; tailMs?: number }): SoundClock {
  const s0 = Date.parse(x.startedAt), e0 = x.endedAt ? Date.parse(x.endedAt) : Infinity, cap0 = ((x.cap0 ?? 0) / x.rate) * 1000;
  const r = runs.find((y) => y.first >= s0 - 1000 && y.first < e0);
  if (!r && x.elapsedMs != null && x.headMs != null && x.tailMs != null) {
    // 프레임 기록이 없으면 서버 봉인 로그로 양 끝만 고정하고 그 사이는 고르게 늘입니다. 014013Z 에서 프레임 시계와 끝 0.05초·중간 최대 0.45초 차이(1배속 짐작은 6.5초).
    const a = s0 + x.headMs - 100, b = s0 + x.elapsedMs - x.tailMs, d = (x.samples / x.rate) * 1000, k = (b - a) / d;
    return { exact: false, wall: (sec) => a + sec * 1000 * k, wav: (ms) => (ms - a) / k / 1000, rate: () => 1 / k };
  }
  if (!r) return { exact: false, wall: (sec) => s0 + sec * 1000, wav: (ms) => (ms - s0) / 1000, rate: () => 1 };
  const X = [cap0, ...r.ends.map((_, k) => cap0 + 100 * (k + 1))], Y = [r.ends[0] - 100, ...r.ends];
  return { exact: true, wall: (sec) => lerp(X, Y, sec * 1000), wav: (ms) => lerp(Y, X, ms) / 1000, rate: (ms) => (lerp(Y, X, ms + 1000) - lerp(Y, X, ms - 1000)) / 2000 };
}

function SoundLanes({ run, test, start, T, total, playing, onSeek, events, silent }: {
  run: QaRunDetail; test: string; start: number; T: number; total: number; playing: boolean; onSeek: (x: number) => void; events: string;
  /** 소리가 영상(av/*.webm)에 들어 있으면 여기선 틀지 않고 줄만 그립니다. */
  silent?: boolean;
}) {
  const { data } = useGetQaRunSound(run.id, { query: { retry: false, staleTime: 60_000 } });
  const notes = (data?.notes ?? []).filter((n) => n.test === test && n.sessions.length);
  const [muted, setMuted] = React.useState(false);
  const [bad, setBad] = React.useState<ReadonlySet<string>>(new Set());
  const refs = React.useRef(new Map<string, HTMLAudioElement>());
  // 소리 0초의 벽시계. web 은 소켓을 먼저 열고(서버가 startedAt 을 찍음) 그 뒤에 AudioContext·워클릿을 띄워 캡처를 시작합니다 —
  // 그 사이가 부하에서 2.6~7.8초라(20260926T002559Z·011220Z) startedAt 에 놓으면 소리가 화면보다 그만큼 앞섭니다.
  // 정답은 녹음자의 첫 오디오 프레임(100ms 배치 하나 뒤, wav 0초에서 cap0 만큼 뒤), 없으면 세션 끝 − 소리 길이(세션 안에서 지연이 일정).
  const runs = React.useMemo(() => frameRuns(events), [events]);
  const clocks = new Map(notes.flatMap((n) => n.sessions.map((x) => [x.id, soundClock(runs, x)] as const)));
  const sess = notes.flatMap((n) => n.sessions.map((x) => {
    const c = clocks.get(x.id)!, dur = x.samples / x.rate;
    return { id: x.id, at: (c.wall(0) - start) / 1000, end: (c.wall(dur) - start) / 1000, dur, clock: c as SoundClock | null };
  }));
  const soundGuess = [...clocks.values()].some((c) => !c.exact);
  // 서버 소리가 없으면(S3 7일 만료·DB 없음) 원고 wav 를 녹음 시작에 놓습니다. DB 가 없으면 「녹음 시작」 단계 시각이 자리입니다.
  const script = data?.script;
  if (!notes.length && data?.gone && script)
    for (const s of run.steps) if (s.step_id?.startsWith(`${test}.`) && /녹음 시작/.test(s.title) && s.t0)
      sess.push({ id: s.step_id, at: (Date.parse(s.t0) - start) / 1000, end: (Date.parse(s.t0) - start) / 1000 + script.sec, dur: script.sec, clock: null });
  const guess = (id: string) => !notes.length || bad.has(id);
  const why = data?.gone ?? "서버 소리 없음(S3 7일 만료)";
  /** 회의 축 ms → 영상 초. 그 ms 가 든 세션의 벽시계 시작 + 세션 안 거리. */
  const place = (n: (typeof notes)[number], ms: number) => {
    const x = [...n.sessions].reverse().find((y) => y.offsetMs <= ms) ?? n.sessions[0];
    return (clocks.get(x.id)!.wall((ms - x.offsetMs) / 1000) - start) / 1000;
  };
  /** 노트 시각은 세션을 빈틈없이 이어 붙인 오디오 기준이라, 중지를 걸친 구간(pyannote 턴)을 한 막대로 그리면 빈칸을 덮습니다. 세션마다 잘라 그립니다. */
  const spans = (n: (typeof notes)[number], a: number, b: number) => n.sessions.flatMap((x) => {
    const lo = Math.max(a, x.offsetMs), hi = Math.min(b, x.offsetMs + (x.samples / x.rate) * 1000);
    // 자기 세션 시계로 셉니다 — place 는 경계값(앞 세션 끝 = 뒤 세션 offset)에서 뒤 세션을 골라 앞 조각을 빈칸 끝까지 늘렸습니다(20260927T055845Z F1).
    const at = (ms: number) => (clocks.get(x.id)!.wall((ms - x.offsetMs) / 1000) - start) / 1000;
    return hi - lo >= 100 ? [[at(lo), at(hi)] as const] : []; // 경계에 걸친 몇 ms 자투리는 최소 폭 때문에 빈칸으로 번집니다
  });
  React.useEffect(() => {
    for (const x of sess) {
      const el = refs.current.get(x.id);
      if (!el) continue;
      // 소리 위치는 벽시계에서 거꾸로 셉니다. 캡처가 느렸던 만큼 느리게 틀어야 화면과 같이 갑니다(playbackRate, 음정은 브라우저가 유지).
      const want = x.clock ? x.clock.wav(start + T * 1000) : T - x.at, inside = want >= 0 && want < x.dur;
      if (x.clock) el.playbackRate = Math.max(0.5, Math.min(2, x.clock.rate(start + T * 1000)));
      if (Math.abs(el.currentTime - Math.max(0, Math.min(want, x.dur))) > 0.15) el.currentTime = Math.max(0, Math.min(want, x.dur));
      if (playing && inside) { if (el.paused) el.play().catch(() => {}); } else if (!el.paused) el.pause();
    }
  });
  if (!sess.length) return null;
  const pct = (x: number) => `${Math.max(0, Math.min(100, (x / (total || 1)) * 100))}%`;
  // 영상보다 먼저 시작했거나 늦게 끝난 구간(늦게 연 둘째 탭 영상 등)은 영상 범위로 자릅니다 — 안 자르면 막대가 줄 밖으로 넘칩니다.
  const w = (a: number, b: number) => {
    const x0 = Math.max(0, a), x1 = Math.min(total, b);
    return x1 <= x0 ? "0%" : `${Math.max(0.2, ((x1 - x0) / (total || 1)) * 100)}%`;
  };
  // 줄이 비면 망가진 것처럼 안 보이게 까닭을 적습니다(측정 안 됨 ≠ 그리기 실패).
  const empty = (why: string) => <span className="absolute inset-0 pl-1 text-[11px] leading-[14px] text-white/40">{why}</span>;
  const row = (label: React.ReactNode, children: React.ReactNode, hint: string) => (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2">
      <span className="cursor-help text-[11px] text-white/60" data-tip={hint}>{label}</span>
      <div className="relative h-3.5 overflow-hidden rounded-[2px] bg-white/5">{children}
        <span className="pointer-events-none absolute top-0 h-full w-px bg-white" style={{ left: pct(T) }} /></div>
    </div>
  );
  return (
    <div data-sound className="flex flex-col gap-1 text-white/85">
      {!silent && sess.map((x) => <audio key={x.id} ref={(el) => { if (el) refs.current.set(x.id, el); else refs.current.delete(x.id); }} data-session={x.id} data-at={x.at}
        src={guess(x.id) ? `/api/qa/run/${run.id}/script.wav` : `/api/qa/run/${run.id}/audio/${x.id}.wav`} preload="auto" muted={muted}
        onError={() => setBad((b) => (b.has(x.id) ? b : new Set(b).add(x.id)))} />)}
      {row(<button type="button" onClick={() => setMuted((m) => !m)} aria-pressed={muted} className="cursor-pointer underline-offset-2 hover:underline">
        {muted ? "소리 끔" : sess.some((x) => guess(x.id)) ? "원고(추정)" : soundGuess ? "소리(추정)" : "소리"}</button>, <>
        {sess.map((x) => <button key={x.id} type="button" data-guess={guess(x.id) || undefined} onClick={() => onSeek(x.at)}
          data-tip={guess(x.id) ? `원고(추정) · ${why} — 원고 wav 를 ${notes.length ? "세션" : `${x.id}`} 시작에 놓음` : `세션 ${x.id} · ${x.dur.toFixed(1)}초`}
          className={cn("absolute top-0 h-full cursor-pointer rounded-[2px]", guess(x.id) ? "border border-dashed border-white/50" : "bg-white/35")}
          style={{ left: pct(x.at), width: w(x.at, x.end) }} />)}
        {sess.every((x) => x.dur <= 0) && empty("없음 — 서버에 쌓인 소리 0초(오디오 적재 실패)")}
      </>, "서버가 실제로 받은 녹음 구간 — 막대 하나가 녹음 세션 하나, 빈칸은 중지. 이름을 누르면 소리 끔/켬")}
      {notes.length > 0 && row("Soniox 전사", <>
        {notes.flatMap((n) => n.segments.map(([a, b, spk, text], i) => {
          const x = place(n, a), y = place(n, b);
          return <button key={`${n.id}${i}`} type="button" data-seg={x.toFixed(2)} onClick={() => onSeek(x)}
            data-tip={`${spk ?? "?"} · ${((b - a) / 1000).toFixed(1)}초 · ${text}`}
            className={cn("absolute top-0 h-full cursor-pointer rounded-[2px] border-white", b - a > 60000 ? "border-2" : "border-r")}
            style={{ left: pct(x), width: w(x, y), background: "rgba(255,255,255,.35)" }} />;
        }))}
        {notes.every((n) => !n.segments.length) && empty("없음 — 전사 조각 0")}
      </>, "STT(Soniox) 전사 조각 — 막대 하나가 문장 하나. 60초 넘는 조각은 굵은 테두리")}
      {notes.length > 0 && row("Soniox 화자", <>
        {notes.flatMap((n) => mergeWords(n.words ?? []).flatMap(([a, b, spk, ses], i) => spans(n, a, b).map(([x, y], j) =>
          <button key={`${n.id}${i}-${j}`} type="button" onClick={() => onSeek(x)} data-tip={`세션 ${ses} · 화자 ${spk} · ${((b - a) / 1000).toFixed(1)}초`}
            className="absolute top-0 h-full cursor-pointer overflow-hidden rounded-[2px] text-center text-[10px] leading-[14px] text-black/70" style={{ left: pct(x), width: w(x, y), background: sonioxColor(spk) }}>{ses}·{spk}</button>)))}
        {notes.every((n) => !(n.words ?? []).length) && empty(notes.some((n) => !n.words) ? "없음 — 이 기능 전 실행" : "없음 — 토큰에 화자가 안 옴")}
      </>, "Soniox 실시간 화자 — 토큰마다 붙어 온 화자를 이어 붙인 구간. 막대 글자는 세션·화자. 화자 번호는 세션(녹음 이어붙임)마다 다시 매겨지므로 다른 세션의 같은 번호는 다른 사람일 수 있고, pyannote 색과도 짝이 아님")}
      {notes.length > 0 && row("pyannote", <>
        {notes.flatMap((n) => n.turns.flatMap(([a, b, spk], i) => spans(n, a, b).map(([x, y], j) =>
          <button key={`${n.id}${i}-${j}`} type="button" onClick={() => onSeek(x)} data-tip={`${spk} · ${((b - a) / 1000).toFixed(1)}초`}
            className="absolute top-0 h-full cursor-pointer rounded-[2px]" style={{ left: pct(x), width: w(x, y), background: speakerColor(spk) }} />)))}
        {notes.every((n) => !n.turns.length) && empty("없음 — 화자 분리 결과 없음(실패·회의 미종료·삭제)")}
      </>, "pyannote 화자 분리 구간 — 회의 뒤에 나온 결과, 색은 pyannote 가 본 화자")}
    </div>
  );
}

/** 토큰마다의 Soniox 화자를 같은 화자끼리 이어 붙인 구간(1.5초 넘게 떨어지면 끊음). */
function mergeWords(w: [number, number, string, number][]) {
  return w.reduce<[number, number, string, number][]>((out, [a, b, s, ses]) => {
    const last = out[out.length - 1];
    if (last && last[2] === s && last[3] === ses && a - last[1] <= 1500) last[1] = b; else out.push([a, b, s, ses]);
    return out;
  }, []);
}

/** 영상 시작 벽시계: events.jsonl 의 `video-start`, 없으면(옛 실행) 파일 mtime − 길이. */
function videoStarts(events: string, test: string) {
  const m = new Map<string, number>();
  for (const l of events.split("\n")) {
    if (!l.includes('"video-start"')) continue;
    try { const e = JSON.parse(l); const at = Date.parse(e.at); if (e.kind === "video-start" && e.test === test && !(m.get(e.who)! <= at)) m.set(e.who, at); } catch { /* 줄 하나 */ }
  }
  return m;
}

/** 페이지마다 남긴 `video-start`(파일 이름이 있는 09-26 뒤 실행만) → 파일 이름별 시작 벽시계와 그 탭을 연 단계. */
function videoOpened(events: string) {
  const m = new Map<string, { at: number; step: string | null; who: string | null; role: string | null }>();
  for (const l of events.split("\n")) {
    if (!l.includes('"video-start"') || !l.includes('"file"')) continue;
    try { const e = JSON.parse(l); if (e.file) m.set(e.file, { at: Date.parse(e.at), step: e.step ?? null, who: e.who ?? null, role: e.role ?? null }); } catch { /* 줄 하나 */ }
  }
  return m;
}
const fileName = (path: string) => path.split("/").pop()!;
/** qa/mux.mjs 가 남긴 `av`: 화면 프레임(브라우저 표시 시각)과 서버 소리를 합친 av/<이름>.webm. 첫 프레임의 벽시계 t0 가 영상 0초라 짐작이 없습니다. */
function avOf(events: string) {
  const m = new Map<string, { av: string; t0: number }>();
  for (const l of events.split("\n")) {
    if (!l.includes('"av"')) continue;
    try { const e = JSON.parse(l); if (e.kind === "av") m.set(e.file, { av: e.av, t0: e.t0 }); } catch { /* 줄 하나 */ }
  }
  return m;
}
const avPath = (f: QaFile, events: string) => avOf(events).get(fileName(f.path))?.av ?? null;

/** 영상 t=0 의 벽시계. Playwright 는 페이지를 만든 순간부터 영상을 채웁니다(첫 화면 전은 첫 프레임을 늘여 씀).
 *  그래서 kit 가 페이지를 만든 직후 남긴 `video-start` 가 정답입니다 — 20260926T002559Z S1·S4 에서 A·B 의 녹음 끝 화면이 0.1초 안에 맞고 종료 응답 0.3초 뒤였습니다.
 *  파일 끝(mtime)은 인코딩이 밀려 2~7초 늦고, 파일 생성(btime)은 첫 화면이 그려질 때라 빈 탭이면 10초 넘게 늦습니다 — 그래서 btime 은 표시만 「추정」으로. */
function videoStart(f: QaFile, files: QaFile[], events: string): { at: number; exact: boolean } | null {
  const own = videoOpened(events).get(fileName(f.path));
  if (own) return { at: own.at, exact: true };
  const m = VIDEO_RE.exec(f.path);
  if (m) {
    // 탭마다 남기기 전 실행: video-start 는 그 계정의 첫 페이지 것 하나뿐입니다. 첫 페이지 = 먼저 생긴 파일(없으면 가장 긴 것).
    const sib = files.filter((x) => { const k = VIDEO_RE.exec(x.path); return k?.[1] === m[1] && k[2] === m[2]; });
    const first = sib.every((x) => x.btime) ? [...sib].sort((x, y) => x.btime!.localeCompare(y.btime!))[0] : [...sib].sort((x, y) => y.size - x.size)[0];
    const mark = videoStarts(events, m[1]).get(m[2]);
    if (first?.path === f.path && mark != null) return { at: mark, exact: true };
  }
  return f.btime ? { at: Date.parse(f.btime), exact: false } : null;
}
const VIDEO_RE = /^pw\/[^/]*-([A-Z]\d+)-[^/]*\/video-([A-Z])\/[^/]+\.webm$/;

/** 한 영상 + 소리 줄. 영상의 자체 막대가 시각의 주인이고 소리 줄은 따라갑니다. */
function VideoWithSound({ run, f, events }: { run: QaRunDetail; f: QaFile; events: string }) {
  const [, test, who] = VIDEO_RE.exec(f.path) ?? [];
  const ref = React.useRef<HTMLVideoElement>(null);
  const [st, setSt] = React.useState({ T: 0, dur: 0, playing: false });
  const up = () => { const v = ref.current; if (v) setSt({ T: v.currentTime, dur: Number.isFinite(v.duration) ? v.duration : 0, playing: !v.paused }); };
  const av = avOf(events).get(fileName(f.path));
  const vs = av ? { at: av.t0, exact: true } : videoStart(f, run.files, events);
  // events 도 btime 도 없는 옛 S3 영상 — 그 테스트 첫 단계 시작(페이지를 만든 직후)으로 어림합니다.
  const first = Math.min(...run.steps.filter((s) => s.step_id?.startsWith(`${test}.`) && s.t0).map((s) => Date.parse(s.t0!)));
  const start = vs?.at ?? (Number.isFinite(first) ? first : null);
  const exact = !!vs?.exact;
  return (
    <div className="flex max-h-full w-full max-w-full flex-col items-center gap-2">
      <video ref={ref} key={f.path} src={qaFile(run.id, avPath(f, events) ?? f.path)} controls autoPlay className="min-h-0 max-w-full flex-1"
        onTimeUpdate={up} onSeeked={up} onPlay={up} onPause={up}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          // Playwright webm 은 길이가 비어(Infinity) 있습니다 — 끝으로 한 번 보내 길이를 받고 되돌립니다.
          if (!Number.isFinite(el.duration)) { el.ondurationchange = () => { if (Number.isFinite(el.duration)) { el.ondurationchange = null; el.currentTime = 0; up(); } }; el.currentTime = 1e7; }
          else up();
        }} />
      {test && start != null && st.dur > 0 && (
        <div className="w-full max-w-[1100px] px-1">
          <SoundLanes run={run} test={test} start={start} T={st.T} total={st.dur} playing={st.playing} events={events} silent={!!av}
            onSeek={(x) => { if (ref.current) ref.current.currentTime = x; }} />
          {!exact && <span className="text-[11px] text-white/50">시작 추정</span>}
        </div>
      )}
    </div>
  );
}

/** 캡처·영상 크게 보기. ←/→·스와이프로 넘기고 Esc·바깥으로 닫습니다. 주소 `?shot=<파일>` 이라 새로고침·공유해도 같은 장입니다. */
function Viewer({ run, items, shot, events, onShot, onClose, name }: {
  run: QaRunDetail; items: QaFile[]; shot: string; events: string; onShot: (path: string) => void; onClose: () => void; name?: (f: QaFile) => string | null;
}) {
  const i = Math.max(0, items.findIndex((f) => f.path === shot));
  const f = items[i];
  const go = React.useCallback((d: number) => { const n = items[(i + d + items.length) % items.length]; if (n) onShot(n.path); }, [i, items, onShot]);
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [go, onClose]);
  const x0 = React.useRef<number | null>(null);
  if (!f) return null;
  const sid = /^steps\/([A-Z]\d+(?:\.\d+)?)-/.exec(f.path)?.[1];
  const st = sid ? run.steps.find((s) => s.step_id === sid) : undefined;
  const mark = st ? (st.status === "passed" ? "✓" : bad(st) ? "✗" : "–") : null;
  return (
    <div role="dialog" aria-modal="true" aria-label="보기" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onPointerDown={(e) => { x0.current = e.clientX; }}
      onPointerUp={(e) => { const dx = x0.current == null ? 0 : e.clientX - x0.current; x0.current = null; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); }}
      className="fixed inset-0 z-50 flex flex-col bg-black">
      <div className="flex items-center gap-3 px-3 py-2 text-[12.5px] text-white/85">
        <span data-pos className="num shrink-0">{i + 1}/{items.length}</span>
        <span className="num min-w-0 flex-1 truncate">
          {sid && <span className="mr-2">{sid}</span>}{st ? st.title.replace(/^[A-Z]\d+(\.\d+)? /, "") : name?.(f) ?? f.path.replace(/^steps\/|^pw\//, "")}
          {mark && <span className={cn("ml-2", mark === "✗" ? "text-[color:var(--lab-bad)]" : "")}>{mark}</span>}
        </span>
        <a href={qaFile(run.id, f.path)} target="_blank" rel="noreferrer" className="shrink-0 underline underline-offset-2">원본</a>
        <button type="button" aria-label="닫기" onClick={onClose} className="cursor-pointer p-1"><X className="size-4" /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-3" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {f.path.endsWith(".webm")
          ? <VideoWithSound key={f.path} run={run} f={f} events={events} />
          : <img key={f.path} src={qaFile(run.id, f.path)} alt={f.path} className="max-h-full max-w-full object-contain" draggable={false} />}
        {items.length > 1 && <>
          <button type="button" aria-label="이전" onClick={() => go(-1)} className="absolute top-1/2 left-2 -translate-y-1/2 cursor-pointer rounded-full bg-black/50 p-2 text-white"><ChevronLeft className="size-5" /></button>
          <button type="button" aria-label="다음" onClick={() => go(1)} className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-full bg-black/50 p-2 text-white"><ChevronRight className="size-5" /></button>
        </>}
      </div>
    </div>
  );
}

/** 두 계정 영상을 한 막대로. 시작 벽시계는 events.jsonl 의 `video-start`, 없으면(옛 실행) 파일 mtime − 길이로 어림합니다. */
function SyncView({ run, test, t, events, onClose, onT }: {
  run: QaRunDetail; test: string; t?: string; events: string; onClose: () => void; onT: (t: number) => void;
}) {
  const vids = React.useMemo(() => {
    const by = new Map<string, QaFile>();
    for (const f of run.files) {
      const m = new RegExp(`^pw/[^/]*-${test}-[^/]*/video-([A-Z])/[^/]+\\.webm$`).exec(f.path);
      if (m && (!by.has(m[1]) || by.get(m[1])!.size < f.size)) by.set(m[1], f);
    }
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [run.files, test]);
  const refs = React.useRef<(HTMLVideoElement | null)[]>([]);
  const [lenOf, setLenOf] = React.useState<Record<string, number>>({});
  const lens = vids.map(([who]) => lenOf[who] ?? null);
  const measure = (el: HTMLVideoElement, who: string) => {
    const put = (d: number) => setLenOf((p) => (p[who] === d ? p : { ...p, [who]: d }));
    // Playwright webm 은 길이가 비어(Infinity) 있을 수 있습니다 — 끝으로 한 번 보내 길이를 받고 되돌립니다.
    if (Number.isFinite(el.duration)) put(el.duration);
    else if (!el.ondurationchange) { el.ondurationchange = () => { if (Number.isFinite(el.duration)) { el.ondurationchange = null; put(el.duration); el.currentTime = 0; } }; el.currentTime = 1e7; }
  };
  // Suspense 가 붙이기 전에 불러 온 영상은 loadedmetadata 가 버려진 렌더에서 끝납니다 — 붙은 뒤 한 번 더 잽니다.
  React.useEffect(() => { refs.current.forEach((el, i) => { if (el && el.readyState >= 1 && vids[i]) measure(el, vids[i][0]); }); }, [vids]); // eslint-disable-line react-hooks/exhaustive-deps
  const avs = vids.map(([, f]) => avOf(events).get(fileName(f.path)));
  const vstarts = vids.map(([, f], i) => (avs[i] ? { at: avs[i]!.t0, exact: true } : videoStart(f, run.files, events)));
  const starts = vstarts.map((x) => x?.at ?? null);
  // 길이를 재는 동안(끝으로 보냈다 0 으로 되돌림) 맞춘 자리가 지워집니다 — 길이까지 다 잰 뒤에 맞춥니다.
  const ready = starts.every((x) => x != null) && lens.every((l) => l != null);
  const guess = vstarts.some((x) => !x?.exact);
  const t0 = ready ? Math.min(...(starts as number[])) : 0;
  const off = starts.map((s) => (s == null ? 0 : (s - t0) / 1000));
  const total = ready ? Math.max(...lens.map((l, i) => (l ?? 0) + off[i])) : 0;
  const [T, setT] = React.useState(() => Number(t) || 0);
  const [playing, setPlaying] = React.useState(false);
  const TRef = React.useRef(T);
  const seek = React.useCallback((x: number) => {
    const v = Math.max(0, Math.min(total || x, x));
    TRef.current = v; setT(v);
    refs.current.forEach((el, i) => { if (el) el.currentTime = Math.max(0, Math.min(v - off[i], lens[i] ?? v)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, off.join(), lens.join()]);
  const didInit = React.useRef(false);
  React.useEffect(() => { if (ready && !didInit.current) { didInit.current = true; seek(Number(t) || 0); } }, [ready, seek, t]);
  React.useEffect(() => {
    if (!playing) { refs.current.forEach((el) => el?.pause()); return; }
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const x = TRef.current + (now - last) / 1000; last = now;
      if (x >= total) { setPlaying(false); return; }
      TRef.current = x; setT(x);
      refs.current.forEach((el, i) => {
        if (!el) return;
        const want = x - off[i];
        if (want < 0 || want > (lens[i] ?? 0)) { el.pause(); return; }
        if (Math.abs(el.currentTime - want) > 0.1) el.currentTime = want;
        if (el.paused) el.play().catch(() => {});
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, total]);
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") seek(TRef.current + 5);
      else if (e.key === "ArrowLeft") seek(TRef.current - 5);
      else if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [seek, onClose]);
  const ticks = ready ? run.steps.filter((s) => s.step_id?.startsWith(`${test}.`) && s.t0)
    .map((s) => ({ s, at: (Date.parse(s.t0!) - t0) / 1000 })).filter((x) => x.at >= 0 && x.at <= total) : [];
  const clock = ready ? kst(new Date(t0 + T * 1000).toISOString())?.time : null;
  const commit = (x: number) => { seek(x); onT(Math.round(x)); };
  return (
    <div role="dialog" aria-modal="true" aria-label="동시 보기" className="fixed inset-0 z-50 flex flex-col bg-black text-white/85">
      <div className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
        <span className="num">{test}</span>
        <span className="num">{clock ?? "—"}{guess && " · 추정"}</span>
        <span className="flex-1" />
        <button type="button" aria-label="닫기" onClick={onClose} className="cursor-pointer p-1"><X className="size-4" /></button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 px-2 md:grid-cols-2">
        {vids.map(([who, f], i) => (
          <figure key={who} className="flex min-h-0 flex-col gap-1">
            <figcaption className="num text-[12px]">{who}</figcaption>
            <video ref={(el) => { refs.current[i] = el; }} src={qaFile(run.id, avPath(f, events) ?? f.path)} muted={!(avs[0] && i === 0)} preload="auto" playsInline
              data-offset={off[i]} className="min-h-0 w-full flex-1 bg-black object-contain"
              onLoadedMetadata={(e) => measure(e.currentTarget, who)} />
          </figure>
        ))}
      </div>
      <div className="flex flex-col gap-1 px-3 py-3">
        {ready && <SoundLanes run={run} test={test} start={t0} T={T} total={total} playing={playing} onSeek={commit} events={events} silent={!!avs[0]} />}
        <div className="relative h-4">
          {ticks.map(({ s, at: x }) => (
            <button key={s.step_id} type="button" data-tick={x.toFixed(2)} data-tip={`${s.title} · ${STEP[s.status] ?? s.status}`} onClick={() => commit(x)}
              style={{ left: `${(x / (total || 1)) * 100}%` }}
              className={cn("absolute top-0 h-4 w-1 -translate-x-1/2 cursor-pointer rounded-[1px]", bad(s) ? "bg-[color:var(--lab-bad)]" : "bg-white/60")} />
          ))}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => setPlaying((p) => !p)} disabled={!ready} className="num w-12 cursor-pointer text-[12.5px]">{playing ? "멈춤" : "재생"}</button>
          <input type="range" min={0} max={total || 0} step={0.1} value={T} aria-label="시각" disabled={!ready}
            onChange={(e) => commit(Number(e.target.value))} className="min-w-0 flex-1" />
          <span className="num w-20 text-right text-[12px]">{T.toFixed(1)}/{total.toFixed(0)}초</span>
        </div>
      </div>
    </div>
  );
}

/** 로그 창: 단계 시각 [t0−5초, t1+5초] 의 server·ai·web·브라우저 줄을 합칩니다. 기본은 경고 이상·노트·세션 줄, 「전체」로 다. */
function StepWindow({ run, s }: { run: QaRunDetail; s: QaStep }) {
  const [all, setAll] = React.useState(false);
  const has = (p: string) => run.files.some((f) => f.path === p);
  const q = (p: string) => useGetQaFile(run.id, encPath(p), { query: { enabled: has(p), retry: false, staleTime: 60_000 } }).data as string | undefined;
  const src: [string, string | undefined][] = [["server", q("logs/server.log")], ["ai", q("logs/ai.log")], ["web", q("logs/web.log")], ["browser", q("events.jsonl")]];
  const a = Date.parse(s.t0!) - 5000, b = (s.t1 ? Date.parse(s.t1) : Date.parse(s.t0!) + (s.ms ?? 0)) + 5000;
  const rows: (Line & { t: number; key: boolean })[] = [];
  for (const [who, text] of src) {
    for (const raw of String(text ?? "").split("\n")) {
      const t = lineTime(raw);
      if (t == null || t < a || t > b) continue;
      const line = kstLog([raw])[0];
      let kind: Line["kind"] = /ERROR|Exception|✗|❌/.test(raw) ? "err" : /WARN|⚠/.test(raw) ? "warn" : undefined;
      let key = !!kind || /session|세션/i.test(raw);
      if (who === "browser") {
        const e = (() => { try { return JSON.parse(raw); } catch { return null; } })();
        if (e?.kind === "http" && e.status >= 400) kind = "err";
        if (e && (e.kind === "console" && e.type === "error" || e.kind === "pageerror")) kind = "err";
        key = !!kind || (e?.kind !== "http" && e?.kind !== "console");
      }
      rows.push({ who, text: line, kind, t, key });
    }
  }
  rows.sort((x, y) => x.t - y.t);
  const shown = all ? rows : rows.filter((r) => r.key);
  return (
    <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <div className="num flex flex-wrap items-center gap-x-3 border-b border-line px-3 py-1.5 text-[12px] text-dim">
        <span className="text-body">{idOf(s)}</span>
        <span>{kst(new Date(a).toISOString())?.time} – {kst(new Date(b).toISOString())?.time}</span>
        {!s.loc && <span>추정</span>}
        <span className="flex-1" />
        <button type="button" aria-pressed={all} onClick={() => setAll((x) => !x)}
          className={cn("cursor-pointer rounded-[4px] px-1.5 py-0.5", all ? "bg-secondary text-ink" : "hover:text-ink")}>전체 {rows.length}</button>
      </div>
      <LogPane title={`${idOf(s)} 창`} lines={shown} live={false} />
    </div>
  );
}

export type RunQuery = { tab?: string; at?: string; shot?: string; sync?: string; t?: string };
export function QaRunView({ id, tab: tabParam, base, onBase, at, shot, sync, t, onQuery, onBack, onIdent, onOpen, onRerun }: {
  id: string; tab?: string; base?: string; onBase: (id: string | undefined) => void;
  at?: string; shot?: string; sync?: string; t?: string;
  /** 주소 query 를 바꿉니다. push = 뒤로가기 한 칸(탭·크게 보기·동시 보기 열기), 아니면 바꿔 끼움(단계 펼침·넘기기·재생 위치). */
  onQuery: (q: RunQuery, push: boolean) => void;
  onBack: () => void; onIdent: (id: string) => void; onOpen: (id: string) => void;
  onRerun: (slot: number, combo: string) => void;
}) {
  // 도는 동안만 다시 묻습니다.
  const { data: run } = useGetQaRunSuspense(id, base ? { base } : undefined, { query: {
    refetchInterval: (q) => (q.state.data?.state === "running" || q.state.data?.state === "starting" ? 4000 : false) } });
  const dg = (run.digest ?? null) as Digest | null;
  // 전체(환경·기간 무관) — 기준 고르기는 버전 비교라 기간을 넘습니다.
  const { data: history = [] } = useGetQaCatalog(undefined, { query: { enabled: !!run.combo,
    select: (c) => c.combos.find((x) => x.name === run.combo)?.history ?? [] } });
  const logs = LOGS.filter((l) => run.files.some((f) => f.path === l));
  const atStep = at ? run.steps.find((s) => idOf(s) === at && s.t0) : undefined;
  const shots = React.useMemo(() => run.files.filter(isShot).sort(byShot), [run.files]);
  // av/*.webm(mux.mjs 가 합친 소리 있는 영상)은 목록에 따로 두지 않고, 원래 영상을 열면 그 파일을 틉니다.
  const videos = run.files.filter((f) => f.path.endsWith(".webm") && !f.path.startsWith("av/"));
  const traces = run.files.filter((f) => f.path.endsWith("trace.zip"));
  // 없는 것은 탭을 두지 않습니다. 옛 ?tab=report 는 요약으로.
  const TABS = ([
    ["summary", "요약"], ["shots", `캡처 ${shots.length}`, shots.length], ["video", `영상 ${videos.length}`, videos.length],
    ["logs", "로그", logs.length + (atStep ? 1 : 0)], ["files", `파일 ${run.files.length}`, run.files.length],
  ] as [Tab, string, number?][]).filter(([, , n]) => n !== 0);
  const tab: Tab = TABS.find(([k]) => k === tabParam)?.[0] ?? "summary";
  const [logPick, setLogPick] = React.useState<string | null>(null);
  const logPath = logPick ?? (tab === "logs" ? (atStep ? WIN : logs[0] ?? null) : null);
  const logQ = useGetQaFile(id, encPath(logPath && logPath !== WIN ? logPath : ""), { query: { enabled: !!logPath && logPath !== WIN, retry: false,
    select: (t): Line[] => kstLog(String(t ?? "").split("\n").filter(Boolean)).map((text) => ({
      text, kind: /ERROR|Exception|✗|❌/.test(text) ? "err" : /WARN|⚠/.test(text) ? "warn" : undefined,
    })) } });
  const log = logPath && logPath !== WIN ? { path: logPath, lines: logQ.isError ? [{ text: "없음", kind: "meta" as const }] : logQ.data ?? [] } : null;
  const hasEvents = run.files.some((f) => f.path === "events.jsonl");
  const eventsQ = useGetQaFile(id, encPath("events.jsonl"), { query: { enabled: !!(sync || shot || tab === "video") && hasEvents, retry: false } });
  const events = eventsQ.data as string | undefined;
  // 영상 시작 벽시계가 events 에 있습니다 — 오기 전에 동시 보기를 그리면 파일 생성 시각으로 한 번 맞추고 굳습니다(20260926T002559Z S1 B 11.5초).
  const eventsReady = !hasEvents || eventsQ.isFetched;
  // `pw/<테스트 폴더>/video-A/page@….webm` → 테스트 id(폴더 이름의 `-F1-`)와 계정
  const vidOf = (path: string) => {
    const [, dir = path, who] = /^pw\/([^/]+)\/(?:video-([^/]+)\/)?/.exec(path) ?? [];
    return { dir, who: who ?? null, test: /-([A-Z]\d+)-/.exec(dir)?.[1] ?? null };
  };
  const label = (path: string) => { const v = vidOf(path); return v.dir.replace(/-/g, " ") + (v.who ? ` · ${v.who}` : ""); };
  // 한 테스트·계정이 탭을 여럿 열면(F3 이어받기) 영상도 여럿입니다 — 연 순서와 연 단계로 가릅니다. 옛 실행은 닫힌 시각만 압니다.
  const opened = React.useMemo(() => videoOpened(events ?? ""), [events]);
  // 한 테스트·계정이 탭을 여럿 열면(F1 늦은 구독, F3 이어받기) 영상도 여럿입니다. 연 시각(video-start, 없으면 파일이 생긴 시각)으로 순서와 연 단계를 붙입니다.
  const bornOf = (f: QaFile) => opened.get(fileName(f.path))?.at ?? (f.btime ? Date.parse(f.btime) : null);
  const stepAt = (test: string | null, t: number) => run.steps
    .filter((s) => test && s.step_id?.startsWith(`${test}.`) && s.t0 && Date.parse(s.t0) <= t)
    .sort((x, y) => Date.parse(x.t0!) - Date.parse(y.t0!)).at(-1)?.step_id ?? null;
  const vmeta = (f: QaFile) => {
    const v = vidOf(f.path), o = opened.get(fileName(f.path)), born = bornOf(f);
    const sib = videos.filter((x) => { const w = vidOf(x.path); return w.dir === v.dir && w.who === v.who; })
      .sort((x, y) => (bornOf(x) ?? Infinity) - (bornOf(y) ?? Infinity) || (x.mtime ?? "").localeCompare(y.mtime ?? ""));
    const i = sib.indexOf(f);
    const ms = born != null && f.mtime ? Date.parse(f.mtime) - born : null;
    const step = i > 0 ? o?.step ?? (born != null ? stepAt(v.test, born) : null) : null;
    const what = o?.role ?? (i === 0 && sib.length > 1 ? "처음 연 탭" : step && `${step} 도중 새로 연 탭`);
    const caption = [o?.who ?? v.who, sib.length > 1 && `브라우저 탭 ${i + 1}/${sib.length}`, what].filter(Boolean).join(" · ");
    const tip = step && !o?.role ? run.steps.find((s) => s.step_id === step)?.title : undefined;
        // Playwright webm 은 탐색 색인이 없어 멀리 뛰면 파일을 다 받아야 그려집니다 — 앞 5초 안의 가운데만.
    return { caption, tip, at: ms ? Math.min(5, Math.max(1, ms / 2000)) : 1 };
  };
  const tabOrder = (x: QaFile, y: QaFile) => (vidOf(x.path).who ?? "").localeCompare(vidOf(y.path).who ?? "") || (bornOf(x) ?? Infinity) - (bornOf(y) ?? Infinity);
  const videoGroups = [...videos.reduce((m, f) => m.set(vidOf(f.path).dir, [...(m.get(vidOf(f.path).dir) ?? []), f]), new Map<string, QaFile[]>())]
    .map(([dir, fs]) => [dir, fs.sort(tabOrder)] as const);
  const syncable = [...new Set(videos.map((f) => vidOf(f.path)).filter((v) => v.test && v.who).map((v) => v.test!))]
    .filter((tid) => new Set(videos.map((f) => vidOf(f.path)).filter((v) => v.test === tid).map((v) => v.who)).size > 1);
  const comboOf = useComboLabel();
  const dep = run.deployment;
  const live = run.state === "running" || run.state === "starting";
  const st = live ? stateOf(run) : { ...stateOf(run), t: dg?.state ?? stateOf(run).t };
  // 이 화면에서 열었으면(push) 닫기 = 뒤로가기, 주소로 바로 열었으면 query 만 뺍니다.
  const pushed = React.useRef(false);
  const openLayer = (q: RunQuery) => { pushed.current = true; onQuery(q, true); };
  const closeLayer = (q: RunQuery) => { if (pushed.current) { pushed.current = false; window.history.back(); } else onQuery(q, false); };
  const onTab = (k: string) => onQuery({ tab: k }, true);
  const viewerItems = shot?.endsWith(".webm") ? videoGroups.flatMap(([, fs]) => fs) : shots;

  return (
    <div className="thin-scroll grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)] overflow-y-auto md:overflow-hidden">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <Button size="icon-sm" variant="ghost" onClick={onBack} aria-label="목록"><ArrowLeft /></Button>
        <h1 className="text-[16px] font-semibold text-ink"><Id id={run.id} /></h1>
        <span className="text-[12.5px] text-dim">{comboOf(run)}</span>
        <span className={cn("text-[12.5px] font-medium", st.c)}>{st.t}</span>
        <span className="num flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] text-dim">
          <EnvName slot={run.slot} />{!run.currentPeriod && <span className="text-faint" data-tip="이 실행의 환경은 내려갔습니다">지난 기간</span>}
          <Id id={run.deploymentId} className="text-dim" onOpen={run.deploymentId ? () => onIdent(run.deploymentId!) : undefined} />
          {dep?.status === "failed" && <span>실패 배포</span>}
          <Id id={run.dataGenId} className="text-dim" onOpen={run.dataGenId ? () => onIdent(run.dataGenId!) : undefined} />
          {run.tags.map((x) => <span key={x}>{x}</span>)}
          <When iso={run.at} /><span>{dur(run.wallMs ?? run.ms)}</span>
          <UsageChip u={dg?.usage} />
          {run.note && <span className="text-faint">{kstText(run.note)}</span>}
        </span>
        <span className="flex-1" />
        {run.combo && !live && <Button size="sm" variant="outline" onClick={() => onRerun(run.slot, run.combo!)}>다시 돌리기</Button>}
      </header>

      <div role="tablist" className="thin-scroll flex items-center gap-1 overflow-x-auto border-b border-line px-4 py-1.5 md:px-5">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => onTab(k)}
            className={cn("num shrink-0 cursor-pointer whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12.5px] transition-colors",
              tab === k ? "bg-secondary text-ink" : "text-dim hover:text-body")}>{label}</button>
        ))}
        <span className="flex-1" />
        {traces.map((f) => (
          <a key={f.path} href={qaFile(run.id, f.path)} download={`${label(f.path)}.trace.zip`} data-tip={f.path}
            className="num inline-flex max-w-[190px] shrink-0 whitespace-nowrap rounded-[5px] px-2 py-1 text-[12px] text-dim hover:bg-secondary hover:text-ink">
            <span className="truncate">trace · {label(f.path)}</span>
          </a>
        ))}
      </div>

      {tab === "logs" ? (
        <div className="grid min-h-[60vh] grid-rows-[auto_minmax(0,1fr)] md:min-h-0 md:grid-cols-[170px_minmax(0,1fr)] md:grid-rows-1">
          <aside className="thin-scroll flex overflow-x-auto border-b border-line md:flex-col md:border-r md:border-b-0 md:py-1.5">
            {[...(atStep ? [WIN] : []), ...logs].map((l) => (
              <button key={l} onClick={() => setLogPick(l)}
                className={cn("num shrink-0 cursor-pointer px-3.5 py-1.5 text-left text-[12.5px] transition-colors",
                  logPath === l ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/50")}>{l === WIN ? `${at} 창` : l}</button>
            ))}
          </aside>
          {logPath === WIN && atStep ? <StepWindow run={run} s={atStep} /> : <LogPane title={log?.path ?? "로그"} lines={log?.lines ?? []} live={false} />}
        </div>
      ) : (
        <div className="thin-scroll min-h-0 overflow-y-auto px-4 py-4 md:px-6">
          {tab === "summary" && <Summary run={run} dg={dg} onOpen={onOpen} history={history} base={base} onBase={onBase}
            at={at} onAt={(a) => onQuery({ at: a }, false)} onLogs={(a) => onQuery({ tab: "logs", at: a }, true)} onShot={(p) => openLayer({ shot: p })} />}

          {tab === "shots" && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
              {shots.map((f) => (
                <button key={f.path} type="button" data-shot={f.path} onClick={() => openLayer({ shot: f.path })} className="group flex cursor-zoom-in flex-col gap-1 text-left">
                  <img src={qaFile(run.id, f.path)} alt={f.path} loading="lazy"
                    className="aspect-video w-full rounded-[4px] border border-line object-cover object-top transition-colors group-hover:border-body" />
                  <span className={cn("num truncate text-[12px]", /failed|실패/.test(f.path) ? "text-bad" : "text-dim")}>{f.path.replace(/^steps\/|\.png$/g, "").replace(/^pw\//, "")}</span>
                </button>
              ))}
            </div>
          )}

          {tab === "video" && (
            <div className="flex flex-col gap-3">
              {syncable.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {syncable.map((tid) => <Button key={tid} size="sm" variant="outline" onClick={() => openLayer({ sync: tid, t: undefined })}>{tid} 동시 보기</Button>)}
                </div>
              )}
              {videoGroups.map(([dir, fs]) => (
                <section key={dir} className="flex flex-col gap-2">
                  <h3 className="truncate text-[13px] text-body">{dir.replace(/-/g, " ")}</h3>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,420px),1fr))] gap-4">
                    {fs.map((f) => { const m = vmeta(f); return (
                      <figure key={f.path} className="flex flex-col gap-1">
                        <button type="button" data-shot={f.path} onClick={() => openLayer({ shot: f.path })} className="cursor-zoom-in">
                          <video preload="metadata" muted src={`${qaFile(run.id, f.path)}#t=${m.at}`} className="pointer-events-none w-full rounded-[4px] border border-line bg-black" />
                        </button>
                        <figcaption className="num truncate text-[12px] text-dim" data-tip={m.tip}>{m.caption}{f.where === "s3" && " · S3"}</figcaption>
                      </figure>
                    ); })}
                  </div>
                </section>
              ))}
            </div>
          )}

          {tab === "files" && (
            <div className="max-w-[1000px] divide-y divide-line-soft border-y border-line">
              {run.files.map((f) => (
                <a key={f.path} href={qaFile(run.id, f.path)} target="_blank" rel="noreferrer"
                  className="num flex items-baseline gap-3 px-3 py-1 text-[12.5px] text-body hover:bg-secondary/50">
                  <span className="min-w-0 flex-1 truncate">{f.path}</span>
                  {f.where === "s3" && <span className="text-[11px] text-dim">S3</span>}
                  <span className="w-[72px] shrink-0 text-right text-dim">{kb(f.size)}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {shot && <Viewer run={run} items={viewerItems} shot={shot} events={events ?? ""} onShot={(p) => onQuery({ shot: p }, false)} onClose={() => closeLayer({ shot: undefined })}
        name={(f) => f.path.endsWith(".webm") ? `${vidOf(f.path).dir.replace(/-/g, " ")} · ${vmeta(f).caption}` : null} />}
      {sync && eventsReady && <SyncView run={run} test={sync} t={t} events={events ?? ""} onClose={() => closeLayer({ sync: undefined, t: undefined })} onT={(x) => onQuery({ t: String(x) }, false)} />}
    </div>
  );
}

function DepLine({ d, onIdent }: { d: Deployment; onIdent?: (id: string) => void }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5 text-[12.5px]">
      <Id id={d.id} className="text-body" onOpen={onIdent ? () => onIdent(d.id) : undefined} />
      <span className={d.status === "failed" ? "text-bad" : "text-faint"}>{d.status === "failed" ? "실패" : d.action}</span>
      <Shas sha={{ server: d.act_server, ai: d.act_ai, web: d.act_web }} />
      <span className="num text-faint">{d.actor ?? "—"} · <When iso={d.started_at} />{d.ended_at && <> – <When iso={d.ended_at} /></>}</span>
    </div>
  );
}

/** 배포(dep_) 또는 데이터 세대(data_) 하나와 그 위에서 돈 실행. */
export function IdentView({ id, onBack, onOpen, onIdent }: {
  id: string; onBack: () => void; onOpen: (id: string) => void; onIdent: (id: string) => void;
}) {
  const { data: x } = useGetIdentSuspense(id);
  const g = x.dataGen ?? null;
  const live = x.kind === "deployment" ? x.deployment.period === x.livePeriod : x.deployments.some((d) => d.period === x.livePeriod);
  return (
    <div className="thin-scroll min-h-0 overflow-y-auto">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <Button size="icon-sm" variant="ghost" onClick={onBack} aria-label="QA"><ArrowLeft /></Button>
        <span className="tag">{id.startsWith("dep_") ? "배포" : "데이터"}</span>
        <h1 className="text-[16px] font-semibold text-ink"><Id id={id} /></h1>
        <EnvName slot={x.slot} className="text-[12.5px]" />
        {!live && <span className="text-[12.5px] text-faint">지난 기간 · 내려감</span>}
      </header>
      <div className="flex flex-col gap-6 px-4 py-4 md:px-5">
          {x.kind === "deployment" && (() => {
            const d = x.deployment;
            const req = { server: d.req_server, ai: d.req_ai, web: d.req_web };
            return (
              <dl className="grid max-w-[900px] grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px]">
                <dt className="tag self-center">상태</dt>
                <dd className={cn("num", d.status === "failed" ? "text-bad" : "text-body")}>{d.status} · {d.action} · exit {d.exit_code ?? "—"}</dd>
                <dt className="tag self-center">요청</dt><dd><Shas sha={req} className="text-[12px]" /></dd>
                <dt className="tag self-center">도는 것</dt><dd><Shas sha={{ server: d.act_server, ai: d.act_ai, web: d.act_web }} className="text-[12px]" /></dd>
                <dt className="tag self-center">기간</dt>
                <dd className="num flex items-baseline gap-2"><Id id={d.period} className="text-body" onOpen={d.period !== d.id ? () => onIdent(d.period) : undefined} />
                  <span className={live ? "text-ok" : "text-faint"}>{live ? "지금" : "끝남"}</span></dd>
                <dt className="tag self-center">데이터</dt><dd><Id id={d.data_gen_id} className="text-body" onOpen={d.data_gen_id ? () => onIdent(d.data_gen_id!) : undefined} /></dd>
                <dt className="tag self-center">누가</dt><dd className="num text-body">{d.actor ?? "—"}</dd>
                <dt className="tag self-center">시각</dt>
                <dd className="num text-body"><When iso={d.started_at} />{d.finished_at && <> → <When iso={d.finished_at} /></>}{d.ended_at && <span className="text-faint"> · 끝 <When iso={d.ended_at} /></span>}</dd>
                <dt className="tag self-center">lab</dt><dd className="num text-dim">{d.lab_sha?.slice(0, 8) ?? "—"}</dd>
                <dt className="tag">설정</dt><dd><ConfigTable config={d.config} className="max-w-[640px] text-[12px]" /></dd>
                {d.note && <><dt className="tag self-center">메모</dt><dd className={d.status === "failed" ? "text-bad" : "text-dim"}>{d.note}</dd></>}
              </dl>
            );
          })()}
          {g && (
            <dl className="grid max-w-[900px] grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px]">
              {x.kind === "deployment" && <><dt className="tag self-center">세대</dt><dd><Id id={g.id} className="text-body" onOpen={() => onIdent(g.id)} /></dd></>}
              <dt className="tag self-center">볼륨</dt><dd className="num text-body">{g.volume}</dd>
              <dt className="tag self-center">생성</dt><dd className="num text-body">{g.volume_created_at ? <When iso={g.volume_created_at} /> : "—"} · {g.reason}</dd>
              <dt className="tag self-center">시각</dt><dd className="num text-body"><When iso={g.started_at} />{g.ended_at ? <> – <When iso={g.ended_at} /></> : " –"}</dd>
            </dl>
          )}
          {x.kind === "data" && x.deployments.length > 0 && (
            <section className="flex flex-col">
              <h2 className="pb-1.5 text-[13px] font-semibold text-ink">배포 <span className="num font-normal text-faint">{x.deployments.length}</span></h2>
              <div className="divide-y divide-line-soft border-y border-line">
                {x.deployments.map((d) => <DepLine key={d.id} d={d} onIdent={onIdent} />)}
              </div>
            </section>
          )}
          <section className="flex flex-col">
            <h2 className="pb-1.5 text-[13px] font-semibold text-ink">실행 <span className="num font-normal text-faint">{x.runs.length}</span></h2>
            {x.runs.length ? <RunTable runs={x.runs} onOpen={onOpen} /> : <p className="text-[12.5px] text-faint">없음</p>}
          </section>
      </div>
    </div>
  );
}
