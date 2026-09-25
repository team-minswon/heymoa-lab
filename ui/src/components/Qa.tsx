import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogPane, type Line } from "@/components/LogPane";
import { ComboCards, ConfigTable, FlowDiagram, History, Shas } from "@/components/Flow";
import { kstLog, when } from "@/lib/time";
import { Id } from "@/components/Id";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetQaCatalogQueryKey, useGetIdentSuspense, useGetQaCatalog, useGetQaCatalogSuspense, useGetQaFile,
  useGetQaRunSuspense, useGetQaSuspense,
} from "@/api/gen";
import {
  encPath, qaFile, type ComboEntry, type Deployment, type Qa, type QaHistory, type QaQuery, type QaRun, type QaRunDetail,
} from "@/lib/api";
import { identColor } from "@/lib/palette";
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
const verdict = (v: string | null) => v === "pass" ? "✓" : v === "fail" ? "✗" : null;

export function Result({ r }: { r: QaRun }) {
  const s = STATE[r.state];
  const tr = r.transcript && r.transcript !== "skip" ? r.transcript : null;
  return (
    <span className="num flex min-w-0 flex-wrap items-baseline gap-x-2.5 text-[12px]">
      <span className={cn("font-sans text-[12.5px] font-medium", s.c)}>{s.t}</span>
      {r.passed !== null && (
        <span className="text-dim">동선 {r.passed + (r.failed ?? 0) + (r.flaky ?? 0)}
          {!!r.failed && <span className="text-bad"> · {r.failed}개 깨짐</span>}
          {!!r.flaky && <span className="text-warn"> · 재시도 통과 {r.flaky}</span>}</span>
      )}
      {tr && <span className={tr === "pass" ? "text-dim" : "text-bad"}>전사{verdict(tr)}</span>}
      {r.chat && r.chat !== "skip" && <span className={r.chat === "pass" ? "text-dim" : "text-bad"}>채팅{verdict(r.chat)}</span>}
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

// 실행 열은 RUN ID 16자, SHA 열은 s·a·w 7자씩이 안 잘리는 폭입니다.
const COLS = "grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[84px_136px_212px_minmax(0,1fr)_40px]";

/** 기록 한 줄. 줄 전체가 열기이고, 식별자는 따로 누르면 복사입니다. */
function RunRow({ r, onOpen }: { r: QaRun; onOpen: (id: string) => void }) {
  const comboOf = useComboLabel();
  return (
    <div role="link" tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r.id); }}
      aria-label={`${r.id} ${STATE[r.state].t}`}
      className={cn("grid cursor-pointer items-center gap-x-3 gap-y-0.5 px-3 py-1.5 transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50 focus-visible:outline-none", COLS)}>
      <span className="num hidden flex-col text-[12px] md:flex">
        <span className="whitespace-nowrap text-dim">{when(r.at)}</span>
        <span className="whitespace-nowrap text-[11.5px]"><EnvName slot={r.slot} />{!r.currentPeriod && <span className="text-faint"> · 지난</span>}</span>
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-baseline gap-2 text-[12.5px]">
          <Id id={r.id} className="text-body" />
          <span className="truncate text-dim md:hidden" title={r.combo ?? r.specs.join(" ")}>{comboOf(r)}</span>
        </span>
        <span className="truncate text-[11.5px] text-faint">
          <EnvName slot={r.slot} className="md:hidden" />{!r.currentPeriod && <span className="md:hidden"> · 지난</span>}
          <span className="mr-1.5 md:hidden" />
          <span className="mr-1.5 hidden text-dim md:inline" title={r.combo ?? r.specs.join(" ")}>{comboOf(r)}</span>
          {r.actor ?? "—"}{r.source === "cli" && " · 터미널"}
        </span>
      </span>
      <span className="hidden min-w-0 flex-col md:flex">
        <Shas sha={r.sha} />
        {r.depStatus === "failed" && <span className="text-[11.5px] text-bad">실패 배포</span>}
      </span>
      <span className="num col-start-2 row-start-1 flex flex-col items-end self-start text-[11.5px] text-faint md:hidden">
        <span className="text-dim">{when(r.at)}</span>{dur(r.wallMs ?? r.ms)}
      </span>
      <span className="col-span-full md:col-span-1"><Result r={r} /></span>
      <span className="num hidden text-right text-[12px] text-faint md:block">{dur(r.wallMs ?? r.ms)}</span>
      {r.state === "fail" && r.failedStep && (
        <span className="col-span-full truncate text-[11.5px] text-bad md:col-span-4 md:col-start-2" title={r.failedStep}>› {r.failedStep}</span>
      )}
    </div>
  );
}

function RunTable({ runs, onOpen, footer }: { runs: QaRun[]; onOpen: (id: string) => void; footer?: React.ReactNode }) {
  return (
    <div className="border-y border-line">
      <div className={cn("hidden gap-3 border-b border-line-soft px-3 py-1.5 md:grid", COLS)}>
        <span className="tag">시작</span><span className="tag">실행 · 조합</span><span className="tag">SHA</span>
        <span className="tag">결과</span><span className="tag text-right">소요</span>
      </div>
      <div className="divide-y divide-line-soft">
        {runs.map((r) => <RunRow key={r.id} r={r} onOpen={onOpen} />)}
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
        <span className={d.status === "failed" ? "text-bad" : "text-faint"}>{d.status === "failed" ? "실패" : d.action} · {when(d.started_at)}</span>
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
            <span className="num text-faint">{q.actor ?? "—"} · {when(q.queued_at)}</span>
            <span className="flex-1" />
            <Button size="xs" variant="ghost" onClick={() => onCancel(q.id, true)}>빼기</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function QaView({
  envs, qa, onRun, onCancel, onOpen,
}: {
  envs: Env[]; qa: Qa | null;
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
  // 카드의 막대·마지막 결과는 이 환경의 지금 기간만(다시 띄우면 비어서 시작). 예상 시간은 서버가 전체에서 냅니다.
  const { data: cat } = useGetQaCatalogSuspense(env ? { slot: env.slot } : undefined);
  // 단계 0개(explore 같은 터미널 도우미)는 관제에서 돌릴 게 없습니다.
  const catalog = React.useMemo(() => cat.combos.filter((x) => x.tests.some((t) => t.steps.length)), [cat]);
  const [picked, setCombo] = React.useState<string>("");
  const combo = picked || catalog[0]?.name || "";
  React.useEffect(() => { if (!slot && envs[0]) setSlotNow(envs[0].name); }, [envs, slot]);

  // 필터·쪽은 주소 query 에 둡니다(replaceState — 히스토리를 안 쌓습니다). 새로고침·공유하면 같은 목록.
  const [filter, setFilter] = React.useState<QaQuery>(() => {
    const q = new URLSearchParams(location.search);
    return { state: (q.get("state") as QaQuery["state"]) ?? undefined, combo: q.get("combo") ?? undefined, actor: q.get("actor") ?? undefined,
    };
  });
  const [page, setPage] = React.useState(() => Math.max(1, Number(new URLSearchParams(location.search).get("page")) || 1));
  React.useEffect(() => {
    if (location.pathname === "/qa") replaceQuery({ ...filter, page: page > 1 ? String(page) : undefined, env: slot.replace(/^env-0*/, "") || undefined });
  }, [filter, page, slot]);
  // 필터·쪽을 바꾸는 동안에는 지금 목록을 둡니다(transition — 뼈대로 바꾸지 않습니다).
  // 기록은 전부 보입니다. 기간으로 나누는 것은 위 조합 카드의 성공·실패 수뿐입니다.
  const { data: list } = useGetQaSuspense({ ...filter, page }, { query: { refetchInterval: 4000 } });
  React.useEffect(() => { if (list.page !== page) setPage(list.page); }, [list.page, page]);
  const pick = (k: keyof QaQuery) => (v: unknown) => React.startTransition(() => {
    setFilter((f) => ({ ...f, [k]: v === ALL ? undefined : String(v) }));
    setPage(1);
  });
  const goPage = (n: number) => React.startTransition(() => setPage(n));
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  const byName = (n?: string | null) => catalog.find((c) => c.name === n);
  const shown = byName(combo);
  const blocked = env?.deployment?.status === "failed";
  const entry = byName(combo);

  return (
    <div className="thin-scroll grid min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-y-auto lg:overflow-hidden">
      <header className="flex h-12 items-center border-b border-line px-4 md:px-5">
        <h1 className="text-[17px] font-semibold text-ink">QA</h1>
      </header>

      <div className="grid lg:min-h-0 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="thin-scroll flex flex-col gap-6 px-4 py-4 md:px-5 lg:min-h-0 lg:overflow-y-auto lg:border-r lg:border-line">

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
              <Button disabled={!env || !entry || blocked} onClick={() => env && entry && onRun(env.slot, entry)}>
                {busy ? "대기열에 넣기" : "실행"}
              </Button>
            </div>
            {blocked && (
              <p role="alert" className="text-[12.5px] text-bad">배포 실패 · {env?.deployment?.note}</p>
            )}
            <ComboCards combos={catalog} value={combo} onChange={setCombo} deployment={env?.deployment?.id} />
          </section>

          {qa && <Active qa={qa} onCancel={onCancel} onOpen={onOpen} />}

          <section className="flex flex-col" aria-label="기록">
            <div className="flex flex-wrap items-center gap-2 pb-1.5">
              <h2 className="text-[13px] font-semibold text-ink">기록</h2>
              <span className="num text-[12px] text-faint">{list.matched}{list.matched !== list.total && ` / ${list.total}`}</span>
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
              <RunTable runs={list.runs} onOpen={onOpen} footer={list.pages > 1 && (
                <div className="flex justify-center border-t border-line-soft px-3 py-1.5">
                  <Pager page={list.page} pages={list.pages} onPage={goPage} />
                </div>
              )} />
            )}
          </section>
        </div>

        <section className="flex h-[75vh] min-w-0 flex-col border-t border-line lg:h-auto lg:min-h-0 lg:border-t-0">
          <div className="flex h-10 shrink-0 items-center border-b border-line px-4 md:px-5">
            <h2 className="text-[13px] font-semibold text-ink">흐름</h2>
          </div>
          <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3 md:px-5">
            {shown ? <FlowDiagram entry={shown} /> : null}
          </div>
        </section>
      </div>
    </div>
  );
}

type Tab = "summary" | "shots" | "video" | "logs" | "files";
const LOGS = ["logs/server.log", "logs/ai.log", "logs/web.log", "stdout.log", "db.txt", "events.jsonl"];

function Field({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex min-w-0 items-baseline gap-2"><dt className="tag">{k}</dt><dd className="min-w-0 text-[12.5px]">{children}</dd></div>;
}

const SVC = ["server", "ai", "web"] as const;
const STEP: Record<string, string> = { passed: "통과", failed: "실패", timedOut: "시간 초과", skipped: "건너뜀", interrupted: "중단" };
const secs = (ms: number | null) => ms == null ? "—" : ms < 10_000 ? `${(ms / 1000).toFixed(1)}초` : `${Math.round(ms / 1000)}초`;
const delta = (d: number) => `기준 대비 ${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d / 1000).toFixed(1)}초`;
/** Playwright 가 테스트 폴더 이름을 만드는 방식에 가깝게 — 실패 캡처(`pw/<폴더>/test-failed-*.png`)를 테스트에 붙일 때만 씁니다. */
const slugHas = (path: string, test: string) => path.replace(/-/g, " ").includes(test.slice(0, 12).replace(/-/g, " "));

/** 실패가 첫 화면. 실패한 단계 · 기대/실제(에러) · 실패 캡처, 그다음 판정, 그다음 단계 표(직전 통과 대비). */
const AUTO = "__auto";
/** 저장된 에러는 20줄까지라, 첫 줄만 보이고 나머지는 눌러서 펼칩니다. */
function ErrorText({ text }: { text: string }) {
  const [first, ...rest] = text.split("\n");
  const cls = "num whitespace-pre-wrap break-words border-l-2 border-[color:var(--lab-bad)] pl-3 text-[12.5px] leading-relaxed text-body";
  if (!rest.some((l) => l.trim())) return <pre className={cls}>{first}</pre>;
  return (
    <details className={cls}>
      <summary className="cursor-pointer">{first}</summary>
      <pre className="whitespace-pre-wrap break-words text-dim">{rest.join("\n")}</pre>
    </details>
  );
}

function Summary({ run, onOpen, history, base: baseParam, onBase }: {
  run: QaRunDetail; onOpen: (id: string) => void; history: QaHistory[]; base?: string; onBase: (id: string | undefined) => void;
}) {
  const base = run.baseline;
  // 서버가 두 실행의 단계에 같은 key(step_id, 옛 행은 제목으로 맞춘 id)를 붙입니다 — test+idx 는 단계를 끼우면 어긋납니다.
  const baseStep = new Map((base?.steps ?? []).map((s) => [s.key, s]));
  const failed = run.steps.filter((s) => s.idx >= 0 && s.status !== "passed" && s.status !== "skipped");
  const failedTests = run.steps.filter((s) => s.idx === -1 && s.status !== "passed" && s.status !== "skipped");
  // 실패 캡처: 지금 `steps/F1-실패-A.png`, 옛 실행 `steps/NN-실패지점-A.png`, Playwright `test-failed-N.png`.
  const shots = run.files.filter((f) => /test-failed-\d+\.png$/.test(f.path) || /실패지점.*\.png$/.test(f.path) || /^steps\/[A-Z]\d+-실패-[AB]\.png$/.test(f.path));
  // summary 는 판정마다 모양이 달라 명세에서는 열어 둔 객체입니다.
  type Loose = { verdict: string; summary: Record<string, any> | null };
  const tr = run.checks.find((c) => c.name.startsWith("transcript") && c.verdict !== "skip") as Loose | undefined;
  const chat = run.checks.find((c) => c.name === "chat-assignee") as Loose | undefined;
  const obs: { kind: string; text: string }[] = (run.checks.find((c) => c.name === "observations") as Loose | undefined)?.summary?.items ?? [];
  const tests = [...new Set(run.steps.map((s) => s.test))];
  const changed = base ? SVC.filter((k) => base.sha[k] && run.sha[k] && base.sha[k] !== run.sha[k]) : [];

  return (
    <div className="flex max-w-[1100px] flex-col gap-6">
      {obs.length > 0 && (
        <section aria-label="관찰" className="flex flex-col gap-1">
          <h2 className="text-[13px] font-semibold text-warn">관찰 <span className="num font-normal">{obs.length}</span></h2>
          <ul className="flex flex-col gap-0.5 text-[12.5px] text-body">
            {obs.map((o) => <li key={o.text} className="break-words">{o.text}</li>)}
          </ul>
        </section>
      )}
      {(failed.length > 0 || failedTests.length > 0) && (
        <section aria-label="실패" className="flex flex-col gap-3">
          {failed.map((s) => (
            <div key={`${s.test}${s.idx}`} className="flex flex-col gap-1">
              <div className="text-[13px]"><span className="text-dim">{s.test} › </span><span className="font-medium text-bad">{s.title}</span>
                {baseStep.get(s.key)?.status === "passed" && <span className="ml-2 text-[12px] text-warn">새 실패</span>}</div>
              {s.error && <ErrorText text={s.error} />}
            </div>
          ))}
          {!failed.length && failedTests.map((s) => <div key={s.test} className="text-[13px] font-medium text-bad">{s.test}</div>)}
          {shots.length > 0 && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,360px),1fr))] gap-3">
              {shots.map((f) => (
                <a key={f.path} href={qaFile(run.id, f.path)} target="_blank" rel="noreferrer" className="flex flex-col gap-1">
                  <img src={qaFile(run.id, f.path)} alt={f.path} loading="lazy" className="w-full rounded-[4px] border border-line object-contain object-top" />
                  <span className="num truncate text-[11.5px] text-dim">{f.path.replace(/^pw\/|^steps\//, "")}</span>
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      {(tr || chat) && (
        <section aria-label="판정" className="flex flex-col gap-1.5 text-[12.5px]">
          {tr && (
            <div className="num flex flex-wrap gap-x-3">
              <span className="w-12 font-sans text-dim">전사</span>
              <span className={tr.verdict === "fail" ? "text-bad" : "text-ok"}>{tr.verdict}</span>
              {tr.summary?.total != null && <span className="text-body">{tr.summary.heard}/{tr.summary.total} · {Number(tr.summary.mean).toFixed(2)} · 화자 틀림 {tr.summary.misassigned}/{tr.summary.labeled}</span>}
              {(tr.summary?.reasons ?? []).map((r: string) => <span key={r} className="text-bad">{r}</span>)}
            </div>
          )}
          {chat && (
            <div className="flex flex-col gap-1">
              <div className="num flex flex-wrap gap-x-3">
                <span className="w-12 font-sans text-dim">채팅</span>
                <span className={chat.verdict === "fail" ? "text-bad" : "text-ok"}>{chat.verdict}</span>
                <span className="text-body">{(chat.summary?.names ?? []).join(", ") || "이름 없음"}</span>
                {chat.summary?.noteIds && <span className="text-dim">noteIds {chat.summary.noteIds.length}</span>}
              </div>
              {chat.verdict === "fail" && chat.summary?.a && (
                <p className="ml-[60px] max-w-[80ch] whitespace-pre-line text-[12.5px] text-body">{String(chat.summary.a).slice(0, 500)}</p>
              )}
            </div>
          )}
        </section>
      )}

      <section aria-label="단계" className="flex flex-col">
        <div className="flex flex-wrap items-baseline gap-x-3 pb-1.5 text-[12.5px]">
          <h2 className="text-[13px] font-semibold text-ink">단계</h2>
          <Select value={baseParam ?? AUTO} onValueChange={(v) => onBase(v === AUTO ? undefined : String(v))}>
            <SelectTrigger className="h-7 text-[12px]" aria-label="기준">
              <SelectValue>{(v: string) => v === AUTO ? "기준 직전 통과" : "기준 지정"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO}>직전 통과</SelectItem>
              {history.filter((h) => h.id !== run.id).map((h) => (
                <SelectItem key={h.id} value={h.id}><span className="num">{h.id}</span><span className={cn("ml-2 text-[12px]", h.state === "pass" ? "text-dim" : "text-bad")}>{STATE[h.state as QaRun["state"]]?.t ?? h.state}</span>
                  <span className="num ml-2 text-[11.5px] text-faint">{h.fakes.length ? "가짜 · " : ""}{h.slot !== run.slot ? `${envName(h.slot)} · ` : ""}{h.period === run.period ? "같은 기간" : "다른 기간"}</span></SelectItem>
              ))}
            </SelectContent>
          </Select>
          {base ? (
            <span className="text-dim">
              <Id id={base.id} className="text-body" onOpen={() => onOpen(base.id)} />
              <span className="num"> · 전체 {dur(base.wallMs)} → {dur(run.wallMs)}</span>
              {changed.length ? <span className="num"> · {changed.map((k) => `${k} ${base.sha[k]!.slice(0, 7)}→${run.sha[k]!.slice(0, 7)}`).join(" · ")}</span> : <span> · SHA 같음</span>}
            </span>
          ) : <span className="text-dim">없음</span>}
        </div>
        {!run.steps.length ? <p className="text-[12.5px] text-dim">기록 없음</p> : (
          <table className="num w-full border-y border-line text-[12.5px]">
            <tbody>
              {tests.map((t) => {
                const head = run.steps.find((s) => s.test === t && s.idx === -1);
                return (
                  <React.Fragment key={t}>
                    <tr className="border-b border-line-soft">
                      <td className="py-1.5 pr-2 font-sans font-medium text-ink">{t}</td>
                      <td className={cn("py-1.5 pr-2 text-right", head?.status === "passed" ? "text-ok" : "text-bad")}>{head ? STEP[head.status] ?? head.status : ""}</td>
                      <td className="py-1.5 pr-2 text-right text-dim">{secs(head?.ms ?? null)}</td>
                      <td className="py-1.5" />
                    </tr>
                    {run.steps.filter((s) => s.test === t && s.idx >= 0).map((s) => {
                      const b = baseStep.get(s.key);
                      const d = b?.ms != null && s.ms != null ? s.ms - b.ms : null;
                      const slow = d != null && d > 5000 && d > (b!.ms ?? 0) * 0.5;
                      return (
                        <tr key={s.idx} className="border-b border-line-soft last:border-b-0">
                          <td className="py-1 pr-2 pl-3 font-sans text-body">{s.title}</td>
                          <td className={cn("py-1 pr-2 text-right whitespace-nowrap", s.status === "passed" || s.status === "skipped" ? "text-faint" : "text-bad")}>{STEP[s.status] ?? s.status}</td>
                          <td className="py-1 pr-2 text-right whitespace-nowrap text-body">{secs(s.ms)}</td>
                          <td className={cn("py-1 text-right whitespace-nowrap", slow ? "text-warn" : "hidden text-faint sm:table-cell")}>{d == null ? "" : delta(d)}</td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function QaRunView({ id, tab: tabParam, onTab, base, onBase, onBack, onIdent, onOpen, onRerun }: {
  id: string; tab?: string; onTab: (tab: string) => void; base?: string; onBase: (id: string | undefined) => void;
  onBack: () => void; onIdent: (id: string) => void; onOpen: (id: string) => void;
  onRerun: (slot: number, combo: string) => void;
}) {
  // 옛 ?tab=report 는 요약으로 — 보고서의 단계 표·관찰·판정은 요약에 있고 report.md 원문은 파일에 있습니다.
  const tab: Tab = (["summary", "shots", "video", "logs", "files"] as const).find((t) => t === tabParam) ?? "summary";
  // 도는 동안만 다시 묻습니다.
  const { data: run } = useGetQaRunSuspense(id, base ? { base } : undefined, { query: {
    refetchInterval: (q) => (q.state.data?.state === "running" || q.state.data?.state === "starting" ? 4000 : false) } });
  // 전체(환경·기간 무관) — 기준 고르기는 버전 비교라 기간을 넘습니다. 머리의 막대만 이 실행의 기간으로 거릅니다.
  const { data: history = [] } = useGetQaCatalog(undefined, { query: { enabled: !!run.combo,
    select: (c) => c.combos.find((x) => x.name === run.combo)?.history ?? [] } });
  const periodHistory = history.filter((h) => h.period === run.period);
  const logs = LOGS.filter((l) => run.files.some((f) => f.path === l));
  const [logPick, setLogPick] = React.useState<string | null>(null);
  const logPath = logPick ?? (tab === "logs" ? logs[0] ?? null : null);
  const logQ = useGetQaFile(id, encPath(logPath ?? ""), { query: { enabled: !!logPath, retry: false,
    select: (t): Line[] => {
      const raw = String(t ?? "").split("\n").filter(Boolean);
      return kstLog(raw).map((text) => ({
        text, kind: /ERROR|Exception|✗|❌/.test(text) ? "err" : /WARN|⚠/.test(text) ? "warn" : undefined,
      }));
    } } });
  const log = logPath ? { path: logPath, lines: logQ.isError ? [{ text: "없음", kind: "meta" as const }] : logQ.data ?? [] } : null;
  const openLog = setLogPick;

  const shots = run.files.filter((f) => /\.png$/.test(f.path) && (f.path.startsWith("steps/") || /test-failed/.test(f.path)));
  const videos = run.files.filter((f) => f.path.endsWith(".webm"));
  const traces = run.files.filter((f) => f.path.endsWith("trace.zip"));
  const fromS3 = run.files.filter((f) => f.where === "s3").length;
  // `pw/<테스트 이름>/video-A/page@….webm` → 「테스트 이름 · A」
  const label = (path: string) => {
    const [, test = path, who] = /^pw\/([^/]+)\/(?:video-([^/]+)\/)?/.exec(path) ?? [];
    return test.replace(/-/g, " ") + (who ? ` · ${who}` : "");
  };
  const TABS: [Tab, string][] = [
    ["summary", "요약"], ["shots", `캡처 ${shots.length}`], ["video", `영상 ${videos.length}`],
    ["logs", "로그"], ["files", `파일 ${run.files.length}`],
  ];
  const comboOf = useComboLabel();
  const dep = run.deployment;
  const live = run.state === "running" || run.state === "starting";

  return (
    <div className="thin-scroll grid min-h-0 grid-rows-[auto_auto_auto_minmax(0,1fr)] overflow-y-auto md:overflow-hidden">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <Button size="icon-sm" variant="ghost" onClick={onBack} aria-label="목록"><ArrowLeft /></Button>
        <h1 className="text-[16px] font-semibold text-ink"><Id id={run.id} /></h1>
        <Result r={run} />
        <span className="num text-[12px] text-dim">
          {when(run.at)} · <EnvName slot={run.slot} />{!run.currentPeriod && <span className="text-faint" title="이 실행의 환경은 내려갔습니다 — 그때의 앱 주소·데이터는 없습니다"> · 지난 기간 · 내려감</span>} · {comboOf(run)} · {run.actor ?? "—"} · {dur(run.wallMs ?? run.ms)}
        </span>
        <span className="flex-1" />
        {periodHistory.length > 0 && <History items={periodHistory} current={run.id} deployment={run.deploymentId} onOpen={onOpen} />}
        {run.combo && !live && <Button size="sm" variant="outline" onClick={() => onRerun(run.slot, run.combo!)}>다시 돌리기</Button>}
      </header>

      <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <Field k="배포">
          <Id id={run.deploymentId} className="text-body" onOpen={run.deploymentId ? () => onIdent(run.deploymentId!) : undefined} />
          {dep?.status === "failed" && <span className="ml-1.5 text-bad">실패</span>}
        </Field>
        <Field k="데이터"><Id id={run.dataGenId} className="text-body" onOpen={run.dataGenId ? () => onIdent(run.dataGenId!) : undefined} /></Field>
        <Field k="SHA"><Shas sha={run.sha} className="text-[12px]" /></Field>
        {fromS3 > 0 && <Field k="S3"><span className="num text-dim">{fromS3}</span></Field>}
        {(run.note || dep?.note) && <div className="basis-full text-[12px] text-dim">{run.note ?? dep?.note}</div>}
      </dl>

      <div className="thin-scroll flex items-center gap-1 overflow-x-auto border-b border-line px-4 py-1.5 md:px-5">
        {TABS.map(([k, t]) => (
          <button key={k} onClick={() => onTab(k)}
            className={cn("num shrink-0 cursor-pointer whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12.5px] transition-colors",
              tab === k ? "bg-secondary text-ink" : "text-dim hover:text-body")}>{t}</button>
        ))}
        <span className="flex-1" />
        {traces.map((f) => (
          <a key={f.path} href={qaFile(run.id, f.path)} download={`${label(f.path)}.trace.zip`} title={f.path}
            className="num inline-flex max-w-[190px] shrink-0 whitespace-nowrap rounded-[5px] px-2 py-1 text-[12px] text-dim hover:bg-secondary hover:text-ink">
            <span className="truncate">trace · {label(f.path)}</span>
          </a>
        ))}
      </div>

      {tab === "logs" ? (
        <div className="grid min-h-[60vh] grid-rows-[auto_minmax(0,1fr)] md:min-h-0 md:grid-cols-[170px_minmax(0,1fr)] md:grid-rows-1">
          <aside className="thin-scroll flex overflow-x-auto border-b border-line md:flex-col md:border-r md:border-b-0 md:py-1.5">
            {logs.map((l) => (
              <button key={l} onClick={() => openLog(l)}
                className={cn("num shrink-0 cursor-pointer px-3.5 py-1.5 text-left text-[12.5px] transition-colors",
                  log?.path === l ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/50")}>{l}</button>
            ))}
          </aside>
          <LogPane title={log?.path ?? "로그"} lines={log?.lines ?? []} live={false} />
        </div>
      ) : (
        <div className="thin-scroll min-h-0 overflow-y-auto px-4 py-4 md:px-6">
          {tab === "summary" && <Summary run={run} onOpen={onOpen} history={history} base={base} onBase={onBase} />}

          {tab === "shots" && (!shots.length ? <p className="text-[13px] text-dim">없음</p> : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
              {shots.map((f) => (
                <a key={f.path} href={qaFile(run.id, f.path)} target="_blank" rel="noreferrer" className="group flex flex-col gap-1">
                  <img src={qaFile(run.id, f.path)} alt={f.path} loading="lazy"
                    className="aspect-video w-full rounded-[4px] border border-line object-cover object-top transition-colors group-hover:border-body" />
                  <span className={cn("num truncate text-[12px]", /failed|실패/.test(f.path) ? "text-bad" : "text-dim")}>{f.path.replace(/^steps\/|\.png$/g, "").replace(/^pw\//, "")}</span>
                </a>
              ))}
            </div>
          ))}

          {tab === "video" && (!videos.length ? <p className="text-[13px] text-dim">없음</p> : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,420px),1fr))] gap-4">
              {videos.map((f) => (
                <figure key={f.path} className="flex flex-col gap-1">
                  <video controls preload="metadata" src={qaFile(run.id, f.path)} className="w-full rounded-[4px] border border-line bg-black" />
                  <figcaption className="num truncate text-[12px] text-dim" title={f.path}>
                    {label(f.path)} · {kb(f.size)}{f.where === "s3" && " · S3"}
                  </figcaption>
                </figure>
              ))}
            </div>
          ))}

          {tab === "files" && (
            <div className="max-w-[1000px] divide-y divide-line-soft border-y border-line">
              {run.files.map((f) => (
                <a key={f.path} href={qaFile(run.id, f.path)} target="_blank" rel="noreferrer"
                  className="num flex items-baseline gap-3 px-3 py-1 text-[12.5px] text-body hover:bg-secondary/50">
                  <span className="min-w-0 flex-1 truncate">{f.path}</span>
                  {f.where === "s3" && <span className="text-[11px] text-dim">S3</span>}
                  <span className="text-dim">{kb(f.size)}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DepLine({ d, onIdent }: { d: Deployment; onIdent?: (id: string) => void }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5 text-[12.5px]">
      <Id id={d.id} className="text-body" onOpen={onIdent ? () => onIdent(d.id) : undefined} />
      <span className={d.status === "failed" ? "text-bad" : "text-faint"}>{d.status === "failed" ? "실패" : d.action}</span>
      <Shas sha={{ server: d.act_server, ai: d.act_ai, web: d.act_web }} />
      <span className="num text-faint">{d.actor ?? "—"} · {when(d.started_at)}{d.ended_at ? ` – ${when(d.ended_at)}` : ""}</span>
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
                <dd className="num text-body">{when(d.started_at)}{d.finished_at && ` → ${when(d.finished_at)}`}{d.ended_at && <span className="text-faint"> · 끝 {when(d.ended_at)}</span>}</dd>
                <dt className="tag self-center">lab</dt><dd className="num text-dim">{d.lab_sha?.slice(0, 8) ?? "—"}</dd>
                <dt className="tag self-center">바깥</dt><dd className="num text-body">{d.config?.fakes.length ? `가짜 ${d.config.fakes.join(",")}` : "진짜"}</dd>
                <dt className="tag">설정</dt><dd><ConfigTable config={d.config} className="max-w-[640px] text-[12px]" /></dd>
                {d.note && <><dt className="tag self-center">메모</dt><dd className={d.status === "failed" ? "text-bad" : "text-dim"}>{d.note}</dd></>}
              </dl>
            );
          })()}
          {g && (
            <dl className="grid max-w-[900px] grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px]">
              {x.kind === "deployment" && <><dt className="tag self-center">세대</dt><dd><Id id={g.id} className="text-body" onOpen={() => onIdent(g.id)} /></dd></>}
              <dt className="tag self-center">볼륨</dt><dd className="num text-body">{g.volume}</dd>
              <dt className="tag self-center">생성</dt><dd className="num text-body">{g.volume_created_at ? when(g.volume_created_at) : "—"} · {g.reason}</dd>
              <dt className="tag self-center">시각</dt><dd className="num text-body">{when(g.started_at)}{g.ended_at ? ` – ${when(g.ended_at)}` : " –"}</dd>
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
