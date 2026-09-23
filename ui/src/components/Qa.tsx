import * as React from "react";
import { ArrowLeft, Download, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogPane, type Line } from "@/components/LogPane";
import { Markdown } from "@/components/Markdown";
import { getQa, getQaCombos, getQaRun, qaFile, type Qa, type QaCombo, type QaFile, type QaQuery, type QaRun } from "@/lib/api";
import { identColor } from "@/lib/palette";
import type { Env } from "@/lib/lab";
import { cn } from "@/lib/utils";

const p2 = (n: number) => String(n).padStart(2, "0");
function when(iso: string) {
  const d = new Date(iso);
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
const dur = (ms: number | null) => ms === null ? "—" : `${Math.floor(ms / 60000)}:${p2(Math.round(ms / 1000) % 60)}`;
const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const envName = (n: number | null) => n === null ? null : `env-${String(n).padStart(3, "0")}`;

const STATE = {
  pass: { t: "통과", v: "success" }, fail: { t: "실패", v: "destructive" },
  running: { t: "도는 중", v: "secondary" }, cut: { t: "끊김", v: "secondary" },
} as const;

function Result({ r }: { r: QaRun }) {
  const s = STATE[r.state];
  return (
    <span className="flex items-center gap-2">
      <Badge variant={s.v}>{s.t}</Badge>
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

const ALL = "__all";
/** 기록 거르기 하나. 「전체」는 값 없음입니다. */
function Filter({ value, onChange, label, items }: {
  value?: string; onChange: (v: unknown) => void; label: string; items: [string, string][];
}) {
  const names = new Map(items);
  return (
    <Select value={value ?? ALL} onValueChange={onChange}>
      <SelectTrigger className="h-7 max-w-[180px] text-[12px]">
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

/** 조합 칸. 관제에서 돌린 것은 고른 이름, 터미널에서 돌린 것은 스펙 파일 이름을 냅니다. */
const comboOf = (r: QaRun) => r.combo ?? (r.specs.map((s) => s.replace(/^tests\/|\.spec\.ts$/g, "")).join(" + ") || "—");

/**
 * QA — 왼쪽에서 고르고 돌리고 기록을 보고, 오른쪽에서 도는 출력을 읽습니다(환경 화면과 같은 짜임).
 * 🔴 **돈이 나가는 버튼입니다.** 누르기 전에 무엇을 부르고 얼마나 걸리는지 한 번 더 묻습니다.
 */
export function QaView({
  envs, qa, lines, jobLabel, onRun, onCancel, onOpen,
}: {
  envs: Env[]; qa: Qa | null; lines: Line[]; jobLabel: string | null;
  onRun: (slot: number, combo: string) => void; onCancel: () => void; onOpen: (id: string) => void;
}) {
  const [combos, setCombos] = React.useState<QaCombo[] | null>(null);
  const [source, setSource] = React.useState<string>("");
  const [slot, setSlot] = React.useState<string>("");
  const [combo, setCombo] = React.useState<string>("");
  React.useEffect(() => {
    getQaCombos().then((c) => {
      setCombos(c?.combos ?? []); setSource(c?.source ?? "");
      if (c?.combos[0]) setCombo((v) => v || c.combos[0].name);
    });
  }, []);
  React.useEffect(() => { if (!slot && envs[0]) setSlot(envs[0].name); }, [envs, slot]);

  const running = qa?.running ?? null;

  // 기록은 여기서 따로 받습니다(거르기·쪽). App 의 4초 폴링(첫 쪽)이 바뀌면 지금 쪽을 다시 받습니다.
  // 새 실행은 1쪽 맨 위로 들어오므로 1쪽에 있을 때만 보이고, 다른 쪽은 한 칸씩 밀립니다.
  const [filter, setFilter] = React.useState<QaQuery>({});
  const [page, setPage] = React.useState(1);
  const [list, setList] = React.useState<Qa | null>(null);
  const sig = qa ? qa.runs.map((r) => r.id + r.state).join() : "";
  const fkey = JSON.stringify(filter);
  React.useEffect(() => {
    let off = false;
    getQa({ ...filter, page: String(page) }).then((r) => {
      if (off || !r) return;
      setList(r);
      if (r.page !== page) setPage(r.page);   // 거른 결과가 줄어 쪽이 사라졌으면 서버가 맞춘 쪽으로
    });
    return () => { off = true; };
  }, [sig, fkey, page]);
  const pick = (k: keyof QaQuery) => (v: unknown) => {
    setFilter((f) => ({ ...f, [k]: v === ALL ? undefined : String(v) }));
    setPage(1);
  };
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  return (
    <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex h-14 items-center gap-3 border-b border-line px-5">
        <h1 className="text-[19px] font-semibold text-ink">QA</h1>
        <span className="text-[13px] text-dim">Playwright 동선 · 결과는 <span className="num">qa/runs/</span></span>
      </header>

      <div className="grid min-h-0 grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="thin-scroll flex min-h-0 flex-col gap-5 overflow-y-auto border-r border-line px-5 py-5">

          {/* ── 실행 ── */}
          <section className="rounded-panel border border-line bg-panel p-4">
            {running ? (
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="secondary">도는 중</Badge>
                <span className="num text-[13px] text-body">
                  <span style={{ color: identColor(`env-00${running.slot}`) }}>env-00{running.slot}</span>
                  {" · "}{running.combo}
                </span>
                <span className="num text-[12.5px] text-faint">
                  {running.actor} · {dur(Date.now() - running.at)} 경과
                </span>
                <span className="flex-1" />
                <Button size="sm" variant="destructive" onClick={onCancel}><Square /> 취소</Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="tag">환경</span>
                  <Select value={slot} onValueChange={(v) => setSlot(String(v))}>
                    <SelectTrigger className="h-9 min-w-[120px] font-mono"><SelectValue placeholder="없음" /></SelectTrigger>
                    <SelectContent>
                      {envs.map((e) => <SelectItem key={e.slot} value={e.name}>{e.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </label>
                <label className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="tag">조합{source === "specs" && <span className="ml-1.5 normal-case tracking-normal text-faint">· run.sh --list 없음, 스펙 파일로</span>}</span>
                  <Select value={combo} onValueChange={(v) => setCombo(String(v))}>
                    <SelectTrigger className="h-9 w-full font-mono"><SelectValue placeholder={combos ? "없음" : "읽는 중"} /></SelectTrigger>
                    <SelectContent>
                      {(combos ?? []).map((c) => (
                        <SelectItem key={c.name} value={c.name}>
                          <span className="font-mono">{c.name}</span>
                          {c.desc && <span className="ml-2 text-[12.5px] text-muted-foreground">{c.desc}</span>}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <Button size="lg" disabled={!slot || !combo} onClick={() => onRun(Number(slot.slice(4)), combo)}>
                  <Play /> 실행
                </Button>
              </div>
            )}
          </section>

          {/* ── 기록 ── */}
          <section className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2">
              <span className="text-[14px] font-semibold text-ink">기록</span>
              <span className="num text-[12px] text-faint">{list?.matched ?? 0}건{list && list.matched !== list.total && ` / 전체 ${list.total}`} · 최신순</span>
              <span className="flex-1" />
              <Filter value={filter.state} onChange={pick("state")} label="결과"
                items={[["pass", "통과"], ["fail", "실패"], ["cut", "끊김"], ["running", "도는 중"]]} />
              <Filter value={filter.combo} onChange={pick("combo")} label="조합"
                items={(combos ?? []).map((c) => [c.name, c.name])} />
              <Filter value={filter.actor} onChange={pick("actor")} label="실행자"
                items={(list?.actors ?? []).map((a) => [a, a])} />
            </div>
            {!list ? <p className="text-[13px] text-faint">읽는 중</p> : !list.runs.length ? (
              <p className="text-[13px] text-dim">{fkey === "{}" ? "실행 기록 없음" : "맞는 실행 없음"}</p>
            ) : (
              <div className="overflow-hidden rounded-panel border border-line bg-panel">
                <div className="grid grid-cols-[92px_64px_minmax(0,1fr)_minmax(0,1.3fr)_44px] gap-3 border-b border-line-soft px-3.5 py-2">
                  <span className="tag">시작</span><span className="tag">환경</span><span className="tag">조합 · 누가</span>
                  <span className="tag">결과</span><span className="tag text-right">소요</span>
                </div>
                <div className="divide-y divide-line-soft">
                  {list.runs.map((r) => (
                    <button key={r.id} onClick={() => onOpen(r.id)}
                      className="grid w-full cursor-pointer grid-cols-[92px_64px_minmax(0,1fr)_minmax(0,1.3fr)_44px] items-center gap-3 px-3.5 py-2 text-left transition-colors hover:bg-secondary/50">
                      <span className="num text-[12.5px] text-dim">{when(r.at)}</span>
                      <span className="num text-[12.5px]" style={r.slot ? { color: identColor(`env-00${r.slot}`) } : undefined}>
                        {envName(r.slot) ?? <span className="text-faint">—</span>}
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="num truncate text-[12.5px] text-body" title={r.specs.join(" ")}>{comboOf(r)}</span>
                        <span className="truncate text-[11.5px] text-faint">{r.actor ?? "터미널"}</span>
                      </span>
                      <Result r={r} />
                      <span className="num text-right text-[12px] text-faint">{dur(r.ms)}</span>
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

        <LogPane title={jobLabel ?? "QA 출력"} lines={lines} live={!!running}
          note="실행하면 seed → run 출력이 여기로 흐릅니다" />
      </div>
    </div>
  );
}

type Tab = "report" | "steps" | "video" | "logs" | "files";
const LOGS = ["logs/server.log", "logs/ai.log", "logs/web.log", "stdout.log", "db.txt", "events.jsonl"];

/** 실행 하나. `report.md` 가 먼저이고, 나머지는 그 근거입니다. */
export function QaRunView({ id, onBack }: { id: string; onBack: () => void }) {
  const [run, setRun] = React.useState<(QaRun & { files: QaFile[] }) | null | undefined>(undefined);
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

  return (
    <div className="grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)]">
      <header className="flex h-14 items-center gap-3 border-b border-line px-5">
        <Button size="sm" variant="outline" onClick={onBack}><ArrowLeft /> 목록</Button>
        <h1 className="num text-[17px] font-semibold text-ink">{run.id}</h1>
        <Result r={run} />
        <span className="flex-1" />
        <span className="num text-[12.5px] text-dim">
          {envName(run.slot) && <span style={{ color: identColor(envName(run.slot)!) }}>{envName(run.slot)} · </span>}
          {comboOf(run)} · {run.actor ?? "터미널"} · {dur(run.ms)}
        </span>
      </header>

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
