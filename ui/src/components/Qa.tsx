import * as React from "react";
import { ArrowLeft, Download, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogPane, type Line } from "@/components/LogPane";
import { Markdown } from "@/components/Markdown";
import { ComboCards, FlowDiagram, Shas, fmtDur, shortId, when } from "@/components/Flow";
import { getQa, getQaCatalog, getQaRun, qaFile, type ComboEntry, type Qa, type QaQuery, type QaRun, type QaRunDetail } from "@/lib/api";
import { identColor } from "@/lib/palette";
import type { Env } from "@/lib/lab";
import { cn } from "@/lib/utils";

const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const envName = (n: number | null) => n === null ? null : `env-${String(n).padStart(3, "0")}`;
const dur = (ms: number | null) => ms === null ? "—" : `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, "0")}`;

const STATE = {
  pass: { t: "통과", v: "success" }, fail: { t: "실패", v: "destructive" },
  running: { t: "도는 중", v: "secondary" }, cut: { t: "끊김", v: "secondary" },
} as const;

function Result({ r }: { r: QaRun }) {
  const s = STATE[r.state];
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <Badge variant={s.v}>{s.t}</Badge>
      {r.transcript && r.transcript !== "skip" && (
        <Badge variant={r.transcript === "pass" ? "success" : "destructive"} title="전사 대조 — 원고와 실시간 전사">
          전사 {r.transcript === "pass" ? "✓" : "✗"}
        </Badge>
      )}
      {r.chat && (
        <Badge variant={r.chat === "pass" ? "success" : "destructive"} title="채팅 담당자 판정 — 담당자를 참여자 이름으로 답하는가">
          채팅 {r.chat === "pass" ? "✓" : "✗"}
        </Badge>
      )}
      {r.passed !== null && (
        <span className="num text-[12px] text-dim">
          {r.passed}<span className="text-faint"> 통과</span>
          {!!r.failed && <span className="text-bad"> · {r.failed} 실패</span>}
          {!!r.flaky && <span className="text-warn"> · {r.flaky} 흔들림</span>}
          {!!r.skipped && <span className="text-faint"> · {r.skipped} 건너뜀</span>}
        </span>
      )}
    </span>
  );
}

/** 배포 칸. 배포가 실패 상태였으면 그 위에서 돈 실행이라는 것을 같이 말합니다. */
function DeployCell({ r }: { r: QaRun }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="num truncate text-[12px] text-body" title={r.deploymentId ?? "배포 기록 없음"}>
        {shortId(r.deploymentId)}
        {r.depStatus === "failed" && <span className="ml-1.5 text-bad">실패 배포</span>}
      </span>
      <Shas sha={r.sha} />
    </span>
  );
}

const ALL = "__all";
/** 기록 거르기 하나. 「전체」는 값 없음입니다. */
function Filter({ value, onChange, label, items }: {
  value?: string; onChange: (v: unknown) => void; label: string; items: [string, string][];
}) {
  const names = new Map(items);
  return (
    <Select value={value ?? ALL} onValueChange={onChange}>
      <SelectTrigger className="h-7 max-w-[180px] text-[12px]" aria-label={`${label} 거르기`}>
        <SelectValue>{(v: string) => v === ALL ? `${label} 전체` : names.get(v) ?? v}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label} 전체</SelectItem>
        {items.map(([v, t]) => <SelectItem key={v} value={v}>{t}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** 1 … 4 5 6 … 12 -- 처음·끝·현재 앞뒤 하나. 하나만 빠지는 틈은 부호 대신 번호로 메웁니다. */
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
      <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>이전</Button>
      {pageList(page, pages).map((p, i) => p === null
        ? <span key={`gap${i}`} className="px-1.5 text-[12px] text-faint">…</span>
        : <Button key={p} size="sm" variant={p === page ? "default" : "ghost"} className="num min-w-8"
            aria-current={p === page ? "page" : undefined} onClick={() => onPage(p)}>{p}</Button>)}
      <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>다음</Button>
    </nav>
  );
}

/** 조합 칸. 조합 이름이 없으면(스펙 경로로 돌린 것) 스펙 파일 이름을 냅니다. */
const comboOf = (r: QaRun) => r.combo ?? (r.specs.map((s) => s.replace(/^tests\/|\.spec\.ts$/g, "")).join(" + ") || "—");

/** 고른 환경의 지금 배포 한 줄. **실패 배포면 실행을 막습니다** — run.sh 도 같은 이유로 멈춥니다. */
function EnvDeploy({ env }: { env?: Env }) {
  const d = env?.deployment;
  if (!env) return null;
  if (!d) return <span className="text-[12px] text-faint">배포 기록 없음 — 첫 QA 가 도는 것을 읽어 남깁니다</span>;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="num flex items-center gap-2 text-[12px]">
        <span className="text-body" title={d.id}>{shortId(d.id)}</span>
        <span className={d.status === "failed" ? "text-bad" : "text-faint"}>{d.status === "failed" ? "실패" : d.action} · {when(d.started_at)}</span>
      </span>
      <Shas sha={{ server: d.act_server, ai: d.act_ai, web: d.act_web }} />
    </span>
  );
}

/**
 * QA — 왼쪽에서 환경·조합을 고르고 돌리고 기록을 보고, 오른쪽에서 흐름(무엇이 도나)과 출력을 봅니다.
 * 🔴 **돈이 나가는 버튼입니다.** 누르면 흐름·예상 시간·대상 배포를 한 번 더 보여 주고 묻습니다(App 의 runQa).
 */
export function QaView({
  envs, qa, lines, jobLabel, onRun, onCancel, onOpen,
}: {
  envs: Env[]; qa: Qa | null; lines: Line[]; jobLabel: string | null;
  onRun: (slot: number, entry: ComboEntry) => void; onCancel: () => void; onOpen: (id: string) => void;
}) {
  const [catalog, setCatalog] = React.useState<ComboEntry[] | null>(null);
  const [source, setSource] = React.useState<string>("");
  const [slot, setSlot] = React.useState<string>("");
  const [combo, setCombo] = React.useState<string>("");
  const [preview, setPreview] = React.useState<string | null>(null);
  const running = qa?.running ?? null;
  // 끝나면 지난 실행 겹침·예상 시간이 바뀝니다 — 도는 것이 바뀔 때마다 다시 읽습니다.
  React.useEffect(() => {
    getQaCatalog().then((c) => {
      setCatalog(c?.combos ?? []); setSource(c?.source ?? "");
      if (c?.combos[0]) setCombo((v) => v || c.combos[0].name);
    });
  }, [running?.runId, running?.jobId]);
  React.useEffect(() => { if (!slot && envs[0]) setSlot(envs[0].name); }, [envs, slot]);

  const [pane, setPane] = React.useState<"flow" | "log">("flow");
  React.useEffect(() => { if (running) setPane("log"); }, [running?.runId, running?.jobId]);

  // 기록은 여기서 따로 받습니다(거르기·쪽). App 의 4초 폴링(첫 쪽)이 바뀌면 지금 쪽을 다시 받습니다.
  const [filter, setFilter] = React.useState<QaQuery>({});
  const [page, setPage] = React.useState(1);
  const [list, setList] = React.useState<Qa | null>(null);
  const sig = qa ? qa.runs.map((r) => r.id + r.state).join() + (running?.runId ?? "") : "";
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
  const shown = byName(pane === "flow" && preview ? preview : running?.combo ?? combo) ?? byName(combo);
  const blocked = env?.deployment?.status === "failed";

  return (
    <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex h-14 items-center gap-3 border-b border-line px-5">
        <h1 className="text-[19px] font-semibold text-ink">QA</h1>
        <span className="text-[13px] text-dim">Playwright 동선 · 기록은 관제 DB · 파일은 <span className="num">qa/runs/</span></span>
      </header>

      <div className="grid min-h-0 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="thin-scroll flex min-h-0 flex-col gap-5 overflow-y-auto border-r border-line px-5 py-5">

          {/* ── 실행 ── */}
          <section className="rounded-panel border border-line bg-panel p-4" aria-label="실행">
            {running ? (
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="secondary">도는 중</Badge>
                <span className="num text-[13px] text-body">
                  <span style={{ color: identColor(`env-00${running.slot}`) }}>env-00{running.slot}</span>
                  {" · "}{running.combo}
                </span>
                <span className="num text-[12.5px] text-faint">
                  {running.actor}{running.source === "cli" && " · 터미널"} · {dur(Date.now() - running.at)} 경과
                  {running.deploymentId && <> · <span title={running.deploymentId}>{shortId(running.deploymentId)}</span></>}
                </span>
                <span className="flex-1" />
                {running.jobId
                  ? <Button size="sm" variant="destructive" onClick={onCancel}><Square /> 취소</Button>
                  : <span className="text-[12px] text-faint">터미널에서 돈 실행은 거기서 멈춥니다</span>}
              </div>
            ) : (
              <div className="flex flex-col gap-3.5">
                <div className="flex flex-wrap items-end gap-4">
                  <label className="flex flex-col gap-1.5">
                    <span className="tag">환경</span>
                    <Select value={slot} onValueChange={(v) => setSlot(String(v))}>
                      <SelectTrigger className="h-9 min-w-[120px] font-mono" aria-label="환경"><SelectValue placeholder="없음" /></SelectTrigger>
                      <SelectContent>
                        {envs.map((e) => <SelectItem key={e.slot} value={e.name}>{e.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </label>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="tag">지금 배포</span>
                    <EnvDeploy env={env} />
                  </div>
                  <Button size="lg" disabled={!env || !byName(combo) || blocked} onClick={() => env && byName(combo) && onRun(env.slot, byName(combo)!)}
                    title={blocked ? "지금 배포가 실패 상태입니다 — 환경을 다시 띄우세요" : undefined}>
                    <Play /> 실행
                  </Button>
                </div>
                {blocked && (
                  <p role="alert" className="rounded-block border border-[color:var(--lab-bad)]/35 bg-destructive/10 px-3 py-2 text-[12.5px] text-[color:var(--el-error-strong)]">
                    {env?.name} 의 지금 배포가 실패 상태입니다 — {env?.deployment?.note}. 도는 것이 요청과 달라 결과를 믿을 수 없습니다. 환경을 다시 띄우세요.
                  </p>
                )}
                <div className="flex flex-col gap-1.5">
                  <span className="tag">조합{source === "specs" && <span className="ml-1.5 normal-case tracking-normal text-faint">· run.sh --list 없음, 스펙 파일로</span>}
                    <span className="ml-1.5 normal-case tracking-normal text-faint">· 올리거나 머물면 오른쪽에 흐름</span></span>
                  {!catalog ? <p className="text-[13px] text-faint">읽는 중</p>
                    : <ComboCards combos={catalog} value={combo} onChange={(n) => { setCombo(n); setPane("flow"); }} onPreview={setPreview} />}
                </div>
              </div>
            )}
          </section>

          {/* ── 기록 ── */}
          <section className="flex flex-col gap-2" aria-label="기록">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-[14px] font-semibold text-ink">기록</span>
              <span className="num text-[12px] text-faint">{list?.matched ?? 0}건{list && list.matched !== list.total && ` / 전체 ${list.total}`} · 최신순</span>
              <span className="flex-1" />
              <Filter value={filter.state} onChange={pick("state")} label="결과"
                items={[["pass", "통과"], ["fail", "실패"], ["cut", "끊김"], ["running", "도는 중"]]} />
              <Filter value={filter.combo} onChange={pick("combo")} label="조합"
                items={(catalog ?? []).map((c) => [c.name, c.name])} />
              <Filter value={filter.actor} onChange={pick("actor")} label="실행자"
                items={(list?.actors ?? []).map((a) => [a, a])} />
            </div>
            {!list ? <p className="text-[13px] text-faint">읽는 중</p> : !list.runs.length ? (
              <p className="text-[13px] text-dim">{fkey === "{}" ? "실행 기록 없음" : "맞는 실행 없음"}</p>
            ) : (
              <div className="overflow-hidden rounded-panel border border-line bg-panel">
                <div className="grid grid-cols-[92px_minmax(0,.8fr)_minmax(0,1.35fr)_minmax(0,.95fr)_40px] gap-3 border-b border-line-soft px-3.5 py-2">
                  <span className="tag">시작 · 환경</span><span className="tag">조합 · 누가</span><span className="tag">배포 · 도는 SHA</span>
                  <span className="tag">결과</span><span className="tag text-right">소요</span>
                </div>
                <div className="divide-y divide-line-soft">
                  {list.runs.map((r) => (
                    <button key={r.id} onClick={() => onOpen(r.id)} aria-label={`${r.id} ${STATE[r.state].t} 열기`}
                      className="grid w-full cursor-pointer grid-cols-[92px_minmax(0,.8fr)_minmax(0,1.35fr)_minmax(0,.95fr)_40px] items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50 focus-visible:outline-none">
                      <span className="flex flex-col">
                        <span className="num whitespace-nowrap text-[12.5px] text-dim">{when(r.at)}</span>
                        <span className="num text-[11.5px]" style={{ color: identColor(`env-00${r.slot}`) }}>{envName(r.slot)}</span>
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="num truncate text-[12.5px] text-body" title={r.specs.join(" ")}>{comboOf(r)}</span>
                        <span className="truncate text-[11.5px] text-faint">{r.actor ?? "—"}{r.source === "cli" && " · 터미널"}</span>
                      </span>
                      <DeployCell r={r} />
                      <Result r={r} />
                      <span className="num text-right text-[12px] text-faint">{dur(r.wallMs ?? r.ms)}</span>
                    </button>
                  ))}
                </div>
                {list.pages > 1 && (
                  <div className="flex justify-center border-t border-line-soft px-3.5 py-2">
                    <Pager page={list.page} pages={list.pages} onPage={setPage} />
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* ── 오른쪽: 흐름 · 출력 ── */}
        <section className="flex min-h-0 min-w-0 flex-col">
          <div role="tablist" aria-label="오른쪽 칸" className="flex h-11 shrink-0 items-center gap-1 border-b border-line bg-panel px-3">
            {([["flow", "흐름"], ["log", "출력"]] as const).map(([k, t]) => (
              <button key={k} role="tab" aria-selected={pane === k} aria-controls={`qa-pane-${k}`} onClick={() => setPane(k)}
                className={cn("cursor-pointer rounded-[5px] px-2.5 py-1 text-[12.5px] transition-colors focus-visible:outline-2 focus-visible:outline-[color:var(--lab-accent)]",
                  pane === k ? "bg-secondary text-ink" : "text-dim hover:text-body")}>
                {t}{k === "log" && running && <span className="ml-1.5 inline-block size-1.5 rounded-full bg-[color:var(--lab-warn)] align-middle" aria-label="도는 중" />}
              </button>
            ))}
            {pane === "flow" && preview && preview !== combo && <span className="ml-2 text-[11.5px] text-faint">미리보기 — 고른 것은 <span className="num">{combo}</span></span>}
          </div>
          {pane === "flow" ? (
            <div id="qa-pane-flow" role="tabpanel" className="thin-scroll min-h-0 overflow-y-auto bg-ground px-5 py-4">
              {shown ? <FlowDiagram entry={shown} /> : <p className="text-[13px] text-faint">조합을 읽는 중</p>}
            </div>
          ) : (
            <div id="qa-pane-log" role="tabpanel" className="grid min-h-0 flex-1">
              <LogPane title={jobLabel ?? "QA 출력"} lines={lines} live={!!running?.jobId}
                note={running && !running.jobId ? "터미널에서 돈 실행 — 출력은 그 터미널과 qa/runs/<ID>/stdout.log" : "실행하면 seed → run 출력이 여기로 흐릅니다"} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

type Tab = "report" | "steps" | "video" | "logs" | "files";
const LOGS = ["logs/server.log", "logs/ai.log", "logs/web.log", "stdout.log", "db.txt", "events.jsonl"];

/** 실행 하나. `report.md` 가 먼저이고, 나머지는 그 근거입니다. */
export function QaRunView({ id, onBack }: { id: string; onBack: () => void }) {
  const [run, setRun] = React.useState<QaRunDetail | null | undefined>(undefined);
  const [tab, setTab] = React.useState<Tab>("report");
  const [report, setReport] = React.useState<string | null>(null);
  const [log, setLog] = React.useState<{ path: string; lines: Line[] } | null>(null);

  React.useEffect(() => {
    getQaRun(id).then(setRun);
    fetch(qaFile(id, "report.md")).then((r) => (r.ok ? r.text() : null)).then(setReport, () => setReport(null));
  }, [id]);

  const openLog = React.useCallback((path: string) => {
    setLog({ path, lines: [{ text: "읽는 중", kind: "meta" }] });
    fetch(qaFile(id, path)).then((r) => (r.ok ? r.text() : Promise.reject(r.status))).then(
      (t) => setLog({ path, lines: t.split("\n").filter(Boolean).map((text) => ({
        text, kind: /ERROR|Exception|✗|❌/.test(text) ? "err" : /WARN|⚠/.test(text) ? "warn" : undefined,
      })) }),
      () => setLog({ path, lines: [{ text: "없음", kind: "meta" }] }));
  }, [id]);

  if (run === undefined) return <div className="p-6 text-[13px] text-faint">읽는 중</div>;
  if (run === null) return (
    <div className="p-6">
      <Button size="sm" variant="outline" onClick={onBack}><ArrowLeft /> 목록</Button>
      <p className="mt-4 text-[13.5px] text-dim">그 실행이 없습니다 ({id})</p>
    </div>
  );

  const steps = run.files.filter((f) => /^steps\/.+\.png$/.test(f.path));
  const videos = run.files.filter((f) => f.path.endsWith(".webm"));
  const traces = run.files.filter((f) => f.path.endsWith("trace.zip"));
  const logs = LOGS.filter((l) => run.files.some((f) => f.path === l));
  // `pw/<테스트 이름>/video-A/page@….webm` → 「테스트 이름 · A」
  const label = (path: string) => {
    const [, test = path, who] = /^pw\/([^/]+)\/(?:video-([^/]+)\/)?/.exec(path) ?? [];
    return test.replace(/-/g, " ") + (who ? ` · ${who}` : "");
  };
  const TABS: [Tab, string][] = [
    ["report", "보고서"], ["steps", `캡처 ${steps.length}`], ["video", `영상 ${videos.length}`],
    ["logs", "로그"], ["files", `파일 ${run.files.length}`],
  ];

  const dep = run.deployment;
  const tr = run.checks.find((c) => c.name.startsWith("transcript"));
  const chat = run.checks.find((c) => c.name === "chat-assignee");
  return (
    <div className="grid min-h-0 grid-rows-[auto_auto_auto_minmax(0,1fr)]">
      <header className="flex h-14 items-center gap-3 border-b border-line px-5">
        <Button size="sm" variant="outline" onClick={onBack}><ArrowLeft /> 목록</Button>
        <h1 className="num text-[17px] font-semibold text-ink">{run.id}</h1>
        <Result r={run} />
        <span className="flex-1" />
        <span className="num text-[12.5px] text-dim">
          <span style={{ color: identColor(envName(run.slot)!) }}>{envName(run.slot)} · </span>
          {comboOf(run)} · {run.actor ?? "—"}{run.source === "cli" && " (터미널)"} · {dur(run.wallMs ?? run.ms)}
        </span>
      </header>

      {/* 무엇 위에서 돌았나 — 실행 시점 배포에서 컨테이너로 읽은 SHA. 이름(env-00N)만으로는 모릅니다. */}
      <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 border-b border-line bg-panel px-5 py-2.5 text-[12.5px]">
        <div className="flex items-baseline gap-2"><dt className="tag">배포</dt>
          <dd className="num text-body" title={run.deploymentId ?? ""}>{run.deploymentId ?? "—"}
            {dep?.status === "failed" && <span className="ml-1.5 text-bad">실패 배포</span>}
            {dep && <span className="ml-1.5 text-faint">{dep.action} · {dep.actor ?? "—"} · {when(dep.started_at)}</span>}</dd></div>
        <div className="flex items-baseline gap-2"><dt className="tag">데이터</dt><dd className="num text-body">{run.dataGenId ?? "—"}</dd></div>
        <div className="flex items-baseline gap-2"><dt className="tag">도는 SHA</dt><dd><Shas sha={run.sha} className="text-[12px]" /></dd></div>
        {tr && (
          <div className="flex items-baseline gap-2"><dt className="tag">전사 대조</dt>
            <dd className={cn("num", tr.verdict === "fail" ? "text-bad" : "text-body")}>
              {tr.verdict}{tr.summary?.total != null && ` · 들은 줄 ${tr.summary.heard}/${tr.summary.total} · 닮음 ${Number(tr.summary.mean).toFixed(2)} · 화자 틀림 ${tr.summary.misassigned}/${tr.summary.labeled}`}
            </dd></div>
        )}
        {chat && (
          <div className="flex min-w-0 items-baseline gap-2"><dt className="tag">채팅 담당자</dt>
            <dd className={cn("num", chat.verdict === "fail" ? "text-bad" : "text-body")}
              title={String(chat.summary?.a ?? "")}>
              {chat.verdict} · 이름 {(chat.summary?.names ?? []).join(", ") || "없음"}{chat.summary?.bad?.length ? ` · 금지어 ${chat.summary.bad.join(", ")}` : ""}
            </dd></div>
        )}
        {dep?.note && <div className="basis-full text-[12px] text-faint">배포 메모 · {dep.note}</div>}
      </dl>

      <div className="thin-scroll flex items-center gap-1 overflow-x-auto border-b border-line bg-panel px-5 py-2">
        {TABS.map(([k, t]) => (
          <button key={k} onClick={() => { setTab(k); if (k === "logs" && !log && logs[0]) openLog(logs[0]); }}
            className={cn("shrink-0 cursor-pointer whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12.5px] transition-colors",
              tab === k ? "bg-secondary text-ink" : "text-dim hover:text-body")}>{t}</button>
        ))}
        <span className="flex-1" />
        {traces.map((f) => (
          <a key={f.path} href={qaFile(run.id, f.path)} download={`${label(f.path)}.trace.zip`}
            className="num inline-flex max-w-[190px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] px-2 py-1 text-[12px] text-[color:var(--lab-accent)] hover:bg-secondary"
            title={`${label(f.path)} · npx playwright show-trace`}>
            <Download className="size-3.5 shrink-0" /><span className="truncate">trace {label(f.path)}</span>
          </a>
        ))}
      </div>

      {tab === "logs" ? (
        <div className="grid min-h-0 grid-cols-[180px_minmax(0,1fr)]">
          <aside className="flex flex-col border-r border-line bg-panel py-2">
            {logs.map((l) => (
              <button key={l} onClick={() => openLog(l)}
                className={cn("num cursor-pointer px-4 py-2 text-left text-[12.5px] transition-colors",
                  log?.path === l ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/50")}>{l}</button>
            ))}
          </aside>
          <LogPane title={log?.path ?? "로그"} lines={log?.lines ?? []} live={false} note="파일 전체" />
        </div>
      ) : (
        <div className="thin-scroll min-h-0 overflow-y-auto px-6 py-5">
          {tab === "report" && (report ? <div className="max-w-[1000px]"><Markdown text={report} /></div>
            : <p className="text-[13.5px] text-dim">report.md 없음 — 끝까지 못 간 실행입니다. 로그의 stdout.log 를 보세요.</p>)}

          {tab === "steps" && (!steps.length ? <p className="text-[13.5px] text-dim">캡처 없음</p> : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
              {steps.map((f) => (
                <a key={f.path} href={qaFile(run.id, f.path)} target="_blank" rel="noreferrer"
                  className="group flex flex-col gap-1.5">
                  <img src={qaFile(run.id, f.path)} alt={f.path} loading="lazy"
                    className="aspect-video w-full rounded-block border border-line object-cover object-top transition-colors group-hover:border-[color:var(--lab-accent)]" />
                  <span className="num truncate text-[12px] text-dim">{f.path.slice(6, -4)}</span>
                </a>
              ))}
            </div>
          ))}

          {tab === "video" && (!videos.length ? <p className="text-[13.5px] text-dim">영상 없음</p> : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(420px,1fr))] gap-5">
              {videos.map((f) => (
                <figure key={f.path} className="flex flex-col gap-1.5">
                  <video controls preload="metadata" src={qaFile(run.id, f.path)}
                    className="w-full rounded-block border border-line bg-black" />
                  <figcaption className="num truncate text-[12px] text-dim" title={f.path}>
                    {label(f.path)} <span className="text-faint">· {kb(f.size)} · 소리 없음</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          ))}

          {tab === "files" && (
            <div className="max-w-[1000px] divide-y divide-line-soft rounded-panel border border-line bg-panel">
              {run.files.map((f) => (
                <a key={f.path} href={qaFile(run.id, f.path)} target="_blank" rel="noreferrer"
                  className="num flex items-baseline gap-3 px-3.5 py-1.5 text-[12.5px] text-body hover:bg-secondary/50">
                  <span className="min-w-0 flex-1 truncate">{f.path}</span>
                  <span className="text-faint">{kb(f.size)}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
