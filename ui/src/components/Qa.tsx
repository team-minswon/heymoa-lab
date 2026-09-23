import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogPane, type Line } from "@/components/LogPane";
import { Markdown } from "@/components/Markdown";
import { ComboCards, FlowDiagram, History, Shas, when } from "@/components/Flow";
import { Id, idShort } from "@/components/Id";
import {
  getIdent, getQa, getQaCatalog, getQaRun, qaFile,
  type ComboEntry, type Deployment, type Ident, type Qa, type QaQuery, type QaRun, type QaRunDetail,
} from "@/lib/api";
import { identColor } from "@/lib/palette";
import type { Env } from "@/lib/lab";
import { cn } from "@/lib/utils";

const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const envName = (n: number | null) => n === null ? null : `env-${String(n).padStart(3, "0")}`;
const dur = (ms: number | null) => ms === null ? "—" : `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`;

const STATE: Record<QaRun["state"], { t: string; c: string }> = {
  pass: { t: "통과", c: "text-ok" }, fail: { t: "실패", c: "text-bad" },
  running: { t: "도는 중", c: "text-warn" }, starting: { t: "seed", c: "text-warn" },
  cut: { t: "끊김", c: "text-faint" }, cancelled: { t: "취소", c: "text-faint" },
};
const verdict = (v: string | null) => v === "pass" ? "✓" : v === "fail" ? "✗" : null;

function Result({ r }: { r: QaRun }) {
  const s = STATE[r.state];
  const tr = r.transcript && r.transcript !== "skip" ? r.transcript : null;
  return (
    <span className="num flex min-w-0 flex-wrap items-baseline gap-x-2.5 text-[12px]">
      <span className={cn("font-sans text-[12.5px] font-medium", s.c)}>{s.t}</span>
      {r.passed !== null && (
        <span className="text-dim">{r.passed}{!!r.failed && <span className="text-bad">/{r.failed}</span>}{!!r.flaky && <span className="text-warn">~{r.flaky}</span>}</span>
      )}
      {tr && <span className={tr === "pass" ? "text-dim" : "text-bad"}>전사{verdict(tr)}</span>}
      {r.chat && <span className={r.chat === "pass" ? "text-dim" : "text-bad"}>채팅{verdict(r.chat)}</span>}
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

const comboOf = (r: QaRun) => r.combo ?? (r.specs.map((s) => s.replace(/^tests\/|\.spec\.ts$/g, "")).join(" + ") || "—");
const EnvName = ({ slot, className }: { slot: number; className?: string }) =>
  <span className={cn("num", className)} style={{ color: identColor(`env-00${slot}`) }}>{envName(slot)}</span>;

const COLS = "grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[84px_minmax(0,.9fr)_minmax(0,1.2fr)_minmax(0,1fr)_40px]";

/** 기록 한 줄. 줄 전체가 열기이고, 식별자는 따로 누르면 복사입니다. */
function RunRow({ r, onOpen }: { r: QaRun; onOpen: (id: string) => void }) {
  return (
    <div role="link" tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r.id); }}
      aria-label={`${r.id} ${STATE[r.state].t}`}
      className={cn("grid cursor-pointer items-center gap-x-3 gap-y-0.5 px-3 py-1.5 transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50 focus-visible:outline-none", COLS)}>
      <span className="num hidden flex-col text-[12px] md:flex">
        <span className="whitespace-nowrap text-dim">{when(r.at)}</span>
        <EnvName slot={r.slot} className="text-[11.5px]" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-baseline gap-2 text-[12.5px]">
          <Id id={r.id} className="text-body" />
          <span className="num truncate text-dim" title={r.specs.join(" ")}>{comboOf(r)}</span>
        </span>
        <span className="truncate text-[11.5px] text-faint">
          <EnvName slot={r.slot} className="mr-1.5 md:hidden" />{r.actor ?? "—"}{r.source === "cli" && " · 터미널"}
        </span>
      </span>
      <span className="hidden min-w-0 flex-col md:flex">
        <Shas sha={r.sha} />
        {r.depStatus === "failed" && <span className="text-[11.5px] text-bad">실패 배포</span>}
      </span>
      <span className="col-start-2 row-start-1 flex flex-col items-end gap-0.5 md:col-start-auto md:row-start-auto md:items-start">
        <Result r={r} />
        <span className="num text-[11px] text-faint md:hidden">{dur(r.wallMs ?? r.ms)}</span>
      </span>
      <span className="num hidden text-right text-[12px] text-faint md:block">{dur(r.wallMs ?? r.ms)}</span>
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
function Active({ qa, onCancel }: { qa: Qa; onCancel: (id: string, queued: boolean) => void }) {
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
            <span className="num text-body">{r.combo}</span>
            <Id id={r.runId ?? r.id} className="text-dim" />
            <span className="num text-faint">{r.actor}{r.source === "cli" && " · 터미널"} · {dur(Date.now() - r.at)}</span>
            <span className="flex-1" />
            {r.jobId
              ? <Button size="xs" variant="ghost" onClick={() => onCancel(r.runId ?? r.id, false)}>취소</Button>
              : <span className="text-[11.5px] text-faint">터미널</span>}
          </li>
        ))}
        {qa.queue.map((q) => (
          <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-[12.5px]">
            <span className="num w-12 text-dim">대기 {q.position}</span>
            <EnvName slot={q.slot} />
            <span className="num text-body">{q.combo}</span>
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
  envs, qa, lines, jobLabel, onRun, onCancel, onOpen,
}: {
  envs: Env[]; qa: Qa | null; lines: Line[]; jobLabel: string | null;
  onRun: (slot: number, entry: ComboEntry) => void; onCancel: (id: string, queued: boolean) => void; onOpen: (id: string) => void;
}) {
  const [catalog, setCatalog] = React.useState<ComboEntry[] | null>(null);
  const [slot, setSlot] = React.useState<string>("");
  const [combo, setCombo] = React.useState<string>("");
  const [preview, setPreview] = React.useState<string | null>(null);
  const running = qa?.running ?? [];
  const busy = running.length + (qa?.queue.length ?? 0) > 0;
  const runSig = running.map((r) => r.id).join();
  // 끝나면 지난 실행 겹침·예상 시간이 바뀝니다.
  React.useEffect(() => {
    getQaCatalog().then((c) => {
      setCatalog(c?.combos ?? []);
      if (c?.combos[0]) setCombo((v) => v || c.combos[0].name);
    });
  }, [runSig]);
  React.useEffect(() => { if (!slot && envs[0]) setSlot(envs[0].name); }, [envs, slot]);

  const [pane, setPane] = React.useState<"flow" | "log">("flow");
  const hasLog = running.some((r) => r.jobId);
  React.useEffect(() => { if (hasLog) setPane("log"); }, [hasLog]);

  const [filter, setFilter] = React.useState<QaQuery>({});
  const [page, setPage] = React.useState(1);
  const [list, setList] = React.useState<Qa | null>(null);
  const sig = qa ? qa.runs.map((r) => r.id + r.state).join() + runSig : "";
  const fkey = JSON.stringify(filter);
  React.useEffect(() => {
    let off = false;
    getQa({ ...filter, page: String(page) }).then((r) => {
      if (off || !r) return;
      setList(r);
      if (r.page !== page) setPage(r.page);
    });
    return () => { off = true; };
  }, [sig, fkey, page]);
  const pick = (k: keyof QaQuery) => (v: unknown) => {
    setFilter((f) => ({ ...f, [k]: v === ALL ? undefined : String(v) }));
    setPage(1);
  };
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  const env = envs.find((e) => e.name === slot);
  const byName = (n?: string | null) => catalog?.find((c) => c.name === n);
  const shown = byName(pane === "flow" && preview ? preview : combo);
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
            {!catalog ? <p className="text-[12.5px] text-faint">…</p>
              : <ComboCards combos={catalog} value={combo} onChange={(n) => { setCombo(n); setPane("flow"); }} onPreview={setPreview} />}
          </section>

          {qa && <Active qa={qa} onCancel={onCancel} />}

          <section className="flex flex-col" aria-label="기록">
            <div className="flex flex-wrap items-center gap-2 pb-1.5">
              <h2 className="text-[13px] font-semibold text-ink">기록</h2>
              <span className="num text-[12px] text-faint">{list?.matched ?? 0}{list && list.matched !== list.total && ` / ${list.total}`}</span>
              <span className="flex-1" />
              <Filter value={filter.state} onChange={pick("state")} label="결과"
                items={[["pass", "통과"], ["fail", "실패"], ["cut", "끊김"], ["cancelled", "취소"]]} />
              <Filter value={filter.combo} onChange={pick("combo")} label="조합"
                items={(catalog ?? []).map((c) => [c.name, c.name])} />
              <Filter value={filter.actor} onChange={pick("actor")} label="실행자"
                items={(list?.actors ?? []).map((a) => [a, a])} />
            </div>
            {!list ? null : !list.runs.length ? (
              <p className="py-2 text-[12.5px] text-faint">없음</p>
            ) : (
              <RunTable runs={list.runs} onOpen={onOpen} footer={list.pages > 1 && (
                <div className="flex justify-center border-t border-line-soft px-3 py-1.5">
                  <Pager page={list.page} pages={list.pages} onPage={setPage} />
                </div>
              )} />
            )}
          </section>
        </div>

        <section className="flex h-[75vh] min-w-0 flex-col border-t border-line lg:h-auto lg:min-h-0 lg:border-t-0">
          <div role="tablist" aria-label="오른쪽 칸" className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-3">
            {([["flow", "흐름"], ["log", "출력"]] as const).map(([k, t]) => (
              <button key={k} role="tab" aria-selected={pane === k} aria-controls={`qa-pane-${k}`} onClick={() => setPane(k)}
                className={cn("cursor-pointer rounded-[5px] px-2.5 py-1 text-[12.5px] transition-colors focus-visible:outline-2 focus-visible:outline-[color:var(--lab-accent)]",
                  pane === k ? "bg-secondary text-ink" : "text-dim hover:text-body")}>
                {t}{k === "log" && hasLog && <span className="ml-1.5 inline-block size-1.5 rounded-full bg-[color:var(--lab-warn)] align-middle" aria-label="도는 중" />}
              </button>
            ))}
            {pane === "flow" && preview && preview !== combo && <span className="num ml-2 text-[11.5px] text-faint">미리보기</span>}
          </div>
          {pane === "flow" ? (
            <div id="qa-pane-flow" role="tabpanel" className="thin-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3 md:px-5">
              {shown ? <FlowDiagram entry={shown} /> : null}
            </div>
          ) : (
            <div id="qa-pane-log" role="tabpanel" className="grid min-h-0 flex-1">
              <LogPane title={jobLabel ?? "출력"} lines={lines} live={hasLog} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

type Tab = "summary" | "report" | "shots" | "video" | "logs" | "files";
const LOGS = ["logs/server.log", "logs/ai.log", "logs/web.log", "stdout.log", "db.txt", "events.jsonl"];

function Field({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex min-w-0 items-baseline gap-2"><dt className="tag">{k}</dt><dd className="min-w-0 text-[12.5px]">{children}</dd></div>;
}

const SVC = ["server", "ai", "web"] as const;
const STEP: Record<string, string> = { passed: "통과", failed: "실패", timedOut: "시간 초과", skipped: "건너뜀", interrupted: "중단" };
const secs = (ms: number | null) => ms == null ? "—" : ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;
/** Playwright 가 테스트 폴더 이름을 만드는 방식에 가깝게 — 실패 캡처(`pw/<폴더>/test-failed-*.png`)를 테스트에 붙일 때만 씁니다. */
const slugHas = (path: string, test: string) => path.replace(/-/g, " ").includes(test.slice(0, 12).replace(/-/g, " "));

/** 실패가 첫 화면. 실패한 단계 · 기대/실제(에러) · 실패 캡처, 그다음 판정, 그다음 단계 표(직전 통과 대비). */
function Summary({ run, onOpen }: { run: QaRunDetail; onOpen: (id: string) => void }) {
  const base = run.baseline;
  const baseStep = new Map((base?.steps ?? []).map((s) => [`${s.test}\u0000${s.idx}`, s]));
  const failed = run.steps.filter((s) => s.idx >= 0 && s.status !== "passed" && s.status !== "skipped");
  const failedTests = run.steps.filter((s) => s.idx === -1 && s.status !== "passed" && s.status !== "skipped");
  const shots = run.files.filter((f) => /test-failed-\d+\.png$/.test(f.path) || /실패지점.*\.png$/.test(f.path));
  const tr = run.checks.find((c) => c.name.startsWith("transcript") && c.verdict !== "skip");
  const chat = run.checks.find((c) => c.name === "chat-assignee");
  const tests = [...new Set(run.steps.map((s) => s.test))];
  const changed = base ? SVC.filter((k) => base.sha[k] && run.sha[k] && base.sha[k] !== run.sha[k]) : [];

  return (
    <div className="flex max-w-[1100px] flex-col gap-6">
      {(failed.length > 0 || failedTests.length > 0) && (
        <section aria-label="실패" className="flex flex-col gap-3">
          {failed.map((s) => (
            <div key={`${s.test}${s.idx}`} className="flex flex-col gap-1">
              <div className="text-[13px]"><span className="text-dim">{s.test} › </span><span className="font-medium text-bad">{s.title}</span>
                {baseStep.get(`${s.test}\u0000${s.idx}`)?.status === "passed" && <span className="ml-2 text-[12px] text-warn">새 실패</span>}</div>
              {s.error && <pre className="num whitespace-pre-wrap break-words border-l-2 border-[color:var(--lab-bad)] pl-3 text-[12.5px] leading-relaxed text-body">{s.error}</pre>}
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
          {base ? (
            <span className="text-dim">
              기준 <button type="button" onClick={() => onOpen(base.id)} className="num cursor-pointer text-body underline decoration-line underline-offset-2 hover:text-ink">{idShort(base.id)}</button>
              <span className="num"> · {secs(base.wallMs)} → {secs(run.wallMs)}</span>
              {changed.length ? <span className="num"> · {changed.map((k) => `${k} ${base.sha[k]!.slice(0, 7)}→${run.sha[k]!.slice(0, 7)}`).join(" · ")}</span> : <span> · SHA 같음</span>}
            </span>
          ) : <span className="text-dim">기준 없음</span>}
        </div>
        {!run.steps.length ? <p className="text-[12.5px] text-dim">기록 없음</p> : (
          <table className="num w-full border-y border-line text-[12.5px]">
            <tbody>
              {tests.map((t) => {
                const head = run.steps.find((s) => s.test === t && s.idx === -1);
                return (
                  <React.Fragment key={t}>
                    <tr className="border-b border-line-soft">
                      <td className="py-1.5 pr-2 font-sans font-medium text-ink" colSpan={2}>{t}</td>
                      <td className={cn("py-1.5 pr-2 text-right", head?.status === "passed" ? "text-ok" : "text-bad")}>{head ? STEP[head.status] ?? head.status : ""}</td>
                      <td className="py-1.5 pr-2 text-right text-dim">{secs(head?.ms ?? null)}</td>
                      <td className="w-16 py-1.5 text-right" />
                    </tr>
                    {run.steps.filter((s) => s.test === t && s.idx >= 0).map((s) => {
                      const b = baseStep.get(`${s.test}\u0000${s.idx}`);
                      const d = b?.ms != null && s.ms != null ? s.ms - b.ms : null;
                      const slow = d != null && d > 5000 && d > (b!.ms ?? 0) * 0.5;
                      return (
                        <tr key={s.idx} className="border-b border-line-soft last:border-b-0">
                          <td className="w-8 py-1 pl-3 text-dim">{s.idx + 1}</td>
                          <td className="py-1 pr-2 font-sans text-body">{s.title}</td>
                          <td className={cn("py-1 pr-2 text-right", s.status === "passed" ? "text-dim" : s.status === "skipped" ? "text-dim" : "text-bad")}>{s.status === "passed" ? "" : STEP[s.status] ?? s.status}</td>
                          <td className="py-1 pr-2 text-right text-body">{secs(s.ms)}</td>
                          <td className={cn("w-16 py-1 text-right", slow ? "text-warn" : "text-dim")}>{d == null ? "" : `${d > 0 ? "+" : ""}${(d / 1000).toFixed(1)}`}</td>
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

export function QaRunView({ id, onBack, onIdent, onOpen, onRerun }: {
  id: string; onBack: () => void; onIdent: (id: string) => void; onOpen: (id: string) => void;
  onRerun: (slot: number, combo: string) => void;
}) {
  const [run, setRun] = React.useState<QaRunDetail | null | undefined>(undefined);
  const [history, setHistory] = React.useState<ComboEntry["history"]>([]);
  const [tab, setTab] = React.useState<Tab>("summary");
  const [report, setReport] = React.useState<string | null>(null);
  const [log, setLog] = React.useState<{ path: string; lines: Line[] } | null>(null);

  React.useEffect(() => {
    getQaRun(id).then((r) => {
      setRun(r);
      if (r?.combo) getQaCatalog().then((c) => setHistory(c?.combos.find((x) => x.name === r.combo)?.history ?? []));
    });
    fetch(qaFile(id, "report.md")).then((r) => (r.ok ? r.text() : null)).then(setReport, () => setReport(null));
  }, [id]);

  const openLog = React.useCallback((path: string) => {
    setLog({ path, lines: [] });
    fetch(qaFile(id, path)).then((r) => (r.ok ? r.text() : Promise.reject(r.status))).then(
      (t) => setLog({ path, lines: t.split("\n").filter(Boolean).map((text) => ({
        text, kind: /ERROR|Exception|✗|❌/.test(text) ? "err" : /WARN|⚠/.test(text) ? "warn" : undefined,
      })) }),
      () => setLog({ path, lines: [{ text: "없음", kind: "meta" }] }));
  }, [id]);

  if (run === undefined) return <div />;
  if (run === null) return (
    <div className="p-5">
      <Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft /> 목록</Button>
      <p className="num mt-3 text-[13px] text-dim">없음 · {id}</p>
    </div>
  );

  const shots = run.files.filter((f) => /\.png$/.test(f.path) && (f.path.startsWith("steps/") || /test-failed/.test(f.path)));
  const videos = run.files.filter((f) => f.path.endsWith(".webm"));
  const traces = run.files.filter((f) => f.path.endsWith("trace.zip"));
  const logs = LOGS.filter((l) => run.files.some((f) => f.path === l));
  const fromS3 = run.files.filter((f) => f.where === "s3").length;
  // `pw/<테스트 이름>/video-A/page@….webm` → 「테스트 이름 · A」
  const label = (path: string) => {
    const [, test = path, who] = /^pw\/([^/]+)\/(?:video-([^/]+)\/)?/.exec(path) ?? [];
    return test.replace(/-/g, " ") + (who ? ` · ${who}` : "");
  };
  const TABS: [Tab, string][] = [
    ["summary", "요약"], ["report", "보고서"], ["shots", `캡처 ${shots.length}`], ["video", `영상 ${videos.length}`],
    ["logs", "로그"], ["files", `파일 ${run.files.length}`],
  ];
  const dep = run.deployment;
  const live = run.state === "running" || run.state === "starting";

  return (
    <div className="thin-scroll grid min-h-0 grid-rows-[auto_auto_auto_minmax(0,1fr)] overflow-y-auto md:overflow-hidden">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <Button size="icon-sm" variant="ghost" onClick={onBack} aria-label="목록"><ArrowLeft /></Button>
        <h1 className="text-[16px] font-semibold text-ink"><Id id={run.id} /></h1>
        <Result r={run} />
        <span className="num text-[12px] text-dim">
          <EnvName slot={run.slot} /> · {comboOf(run)} · {run.actor ?? "—"} · {dur(run.wallMs ?? run.ms)}
        </span>
        <span className="flex-1" />
        {history.length > 0 && <History items={history} current={run.id} onOpen={onOpen} />}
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
          <button key={k} onClick={() => { setTab(k); if (k === "logs" && !log && logs[0]) openLog(logs[0]); }}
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
          {tab === "summary" && <Summary run={run} onOpen={onOpen} />}
          {tab === "report" && (report ? <div className="max-w-[1000px]"><Markdown text={report} /></div>
            : <p className="text-[13px] text-dim">report.md 없음</p>)}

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
  const [x, setX] = React.useState<Ident | null | undefined>(undefined);
  React.useEffect(() => { getIdent(id).then(setX); }, [id]);
  if (x === undefined) return <div />;
  const g = x?.dataGen ?? null;
  return (
    <div className="thin-scroll min-h-0 overflow-y-auto">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <Button size="icon-sm" variant="ghost" onClick={onBack} aria-label="QA"><ArrowLeft /></Button>
        <span className="tag">{id.startsWith("dep_") ? "배포" : "데이터"}</span>
        <h1 className="text-[16px] font-semibold text-ink"><Id id={id} /></h1>
        {x && <EnvName slot={x.slot} className="text-[12.5px]" />}
      </header>
      {!x ? <p className="num px-5 py-4 text-[13px] text-dim">없음</p> : (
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
                <dt className="tag self-center">데이터</dt><dd><Id id={d.data_gen_id} className="text-body" onOpen={d.data_gen_id ? () => onIdent(d.data_gen_id!) : undefined} /></dd>
                <dt className="tag self-center">누가</dt><dd className="num text-body">{d.actor ?? "—"}</dd>
                <dt className="tag self-center">시각</dt>
                <dd className="num text-body">{when(d.started_at)}{d.finished_at && ` → ${when(d.finished_at)}`}{d.ended_at && <span className="text-faint"> · 끝 {when(d.ended_at)}</span>}</dd>
                <dt className="tag self-center">lab</dt><dd className="num text-dim">{d.lab_sha?.slice(0, 8) ?? "—"}</dd>
                <dt className="tag self-center">설정</dt><dd className="num text-dim">{d.config_hash ?? "—"}{d.config?.fakes.length ? ` · 가짜 ${d.config.fakes.join(",")}` : ""}</dd>
                {d.note && <><dt className="tag self-center">메모</dt><dd className={d.status === "failed" ? "text-bad" : "text-dim"}>{d.note}</dd></>}
              </dl>
            );
          })()}
          {g && (
            <dl className="grid max-w-[900px] grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px]">
              {x.kind === "deployment" && <><dt className="tag self-center">세대</dt><dd><Id id={g.id} className="text-body" onOpen={() => onIdent(g.id)} /></dd></>}
              <dt className="tag self-center">볼륨</dt><dd className="num text-body">{g.volume}</dd>
              <dt className="tag self-center">생성</dt><dd className="num text-body">{g.volume_created_at ? when(g.volume_created_at) : "—"} · {g.reason}</dd>
              <dt className="tag self-center">기간</dt><dd className="num text-body">{when(g.started_at)}{g.ended_at ? ` – ${when(g.ended_at)}` : " –"}</dd>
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
      )}
    </div>
  );
}
