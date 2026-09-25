import { HoverTip } from "@/components/HoverTip";
import * as React from "react";
import { Shell, type View } from "@/components/Shell";
import { EnvPending, EnvView } from "@/components/EnvView";
import { NewEnvView } from "@/components/NewEnvView";
import { Activity } from "@/components/Activity";
import { IdentView, QaRunView, QaView } from "@/components/Qa";
import { Confirm, type AskSpec } from "@/components/Confirm";
import { splitLine, type Line } from "@/components/LogPane";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetQaCatalogQueryOptions, useGetAudit, useGetHost, useGetQa, useGetState,
  usePostEnvAction, usePostQaCancel, usePostQaRun, type EnvActionBody, type PostEnvActionMutationVariables,
} from "@/api/gen";
import { failText } from "@/api/fetcher";
import type { ComboEntry } from "@/lib/api";
import { Screen, Skeleton } from "@/components/Boundary";
import { FlowDiagram, Shas, fmtDur } from "@/components/Flow";
import { Id, When } from "@/components/Id";
import { type State } from "@/lib/lab";
import { navigate, parse } from "@/lib/route";

const EMPTY: State = { slots: [], sets: [], domain: null, maxSlot: 9 };

export default function App() {
  // 폴링 넷. 🔴 못 읽은 것을 빈 것으로 보이지 않습니다 — 상태를 못 읽으면 「관제 응답 없음」.
  const qc = useQueryClient();
  const poll = { query: { refetchInterval: 4000 } };
  const stateQ = useGetState(poll);
  const state = stateQ.data ?? EMPTY;
  const host = useGetHost({ query: { refetchInterval: 4000, retry: false } }).data ?? null;
  const audit = useGetAudit(poll).data ?? [];
  const qa = useGetQa(undefined, poll).data ?? null;
  const lastOk = stateQ.dataUpdatedAt;
  const offline = stateQ.isError && !stateQ.data;
  const loading = stateQ.isPending;
  const load = React.useCallback(() => { qc.invalidateQueries(); }, [qc]);
  const envAction = usePostEnvAction();
  const qaRun = usePostQaRun();
  const qaCancel = usePostQaCancel();
  const [view, setViewState] = React.useState<View | null>(() => parse());
  /** 화면을 바꾸면 주소도 바꿉니다. 뒤로가기는 popstate 가 되돌립니다. */
  const setView = React.useCallback((v: View, replace = false) => { navigate(v, replace); setViewState(v); }, []);
  const openIdent = (id: string) => setView({ kind: "ident", id });
  /** 앱 안에서 온 것이면 뒤로, 주소로 바로 열었으면 QA 목록으로. */
  const goBack = () => (history.state?.lab ? history.back() : setView({ kind: "qa" }));
  const [ask, setAsk] = React.useState<AskSpec<any> | null>(null);
  const askRef = React.useRef<AskSpec<any> | null>(null);
  askRef.current = ask;
  // 확인 창은 히스토리에 안 넣습니다. 열린 채 뒤로가기면 창만 닫고 앞으로 한 칸 돌아가 화면은 그대로 둡니다.
  React.useEffect(() => {
    const onPop = () => {
      if (askRef.current) { askRef.current.resolve(null); history.forward(); return; }
      setViewState(parse());
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const [job, setJob] = React.useState<number | null>(null);
  // 실패로 끝난 작업의 환경. 컨테이너 없이 실패하면 목록에 없는데, 그 출력을 보여 줄 자리를 남깁니다.
  const [failedJob, setFailedJob] = React.useState<{ slot: number; code: number } | null>(null);
  const [lines, setLines] = React.useState<Line[]>([]);
  const [pick, setPick] = React.useState("");   // "" = 환경 전체
  // 작업 출력을 보고 있을 때의 이름. 🔴 **없으면 제목이 거짓말을 합니다** —
  // 진단 결과를 띄워 놓고 「env-001 · 전체 로그」라고 적혀 있었습니다.
  const [jobLabel, setJobLabel] = React.useState<string | null>(null);
  const es = React.useRef<EventSource | null>(null);
  const watching = React.useRef<string | null>(null);   // 지금 붙어 있는 작업 id

  const confirm = React.useCallback(<T,>(spec: Omit<AskSpec<T>, "resolve">) =>
    new Promise<T | null>((resolve) => {
      setAsk({ ...spec, resolve: (v) => { setAsk(null); resolve(v as T | null); } } as AskSpec<any>);
    }), []);
  const say = React.useCallback((title: string, body: React.ReactNode) =>
    confirm<boolean>({ title, body, choices: [{ label: "확인", value: true, variant: "default" }] }), [confirm]);

  const append = (l: Line) => setLines((p) => [...p.slice(-4000), l]);

  const tailLogs = React.useCallback((slot: number, service: string) => {
    es.current?.close(); es.current = null;
    setLines([]); setPick(service); setJobLabel(null);
    // 🔴 **내려간 환경에는 안 붙습니다.** 붙으면 404 하나 받고 끊기고 다시 붙습니다.
    if (!state.slots.some((e) => e.slot === slot)) {
      setLines([{ text: `env-00${slot} 내려감`, kind: "meta" }]);
      return;
    }
    const src = new EventSource(`/api/env/${slot}/logs${service ? `?service=${encodeURIComponent(service)}` : ""}`);
    es.current = src;
    src.addEventListener("line", (e) => {
      const raw = JSON.parse((e as MessageEvent).data).text as string;
      // 🔴 **렌더가 아니라 받을 때 가릅니다.** 4천 줄을 매 렌더마다 정규식에 넣으면
      //    로그가 흐르는 동안 화면이 굳습니다.
      const { who, text } = splitLine(raw);
      append({ who, text, kind: /ERROR|Exception|✗|실패/.test(text) ? "err" : /WARN|⚠|경고/.test(text) ? "warn" : undefined });
    });
    // 🔴 **EventSource 는 끊기면 알아서 다시 붙습니다.** 없는 환경을 보고 있으면
    //    그 재접속이 영원히 돌면서 같은 오류를 쌓습니다 -- 끊기면 **닫습니다.**
    //    한 번만 말하고, 다시 붙는 것은 사람이 다른 것을 고를 때입니다.
    src.onerror = () => {
      src.close();
      if (es.current === src) es.current = null;
      append({ text: "— 연결 끊김 —", kind: "meta" });
    };
  }, [state]);

  /** 작업(up·doctor·safety…)의 출력도 **같은 칸**에 흘립니다 — 서랍을 따로 열지 않습니다. */
  function watchJob(id: string, slot: number | null, label: string) {
    es.current?.close();
    setJob(slot); setLines([]); setPick(""); setJobLabel(label);
    const src = new EventSource(`/api/job/${id}/stream`);
    es.current = src; watching.current = id;
    src.addEventListener("line", (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      const { who, text } = splitLine(d.text as string);
      const err = d.stream === "err" || /ERROR|Exception|✗|실패/.test(text);
      if (err) errs.push(text);
      append({ who, text, kind: err ? "err" : undefined });
    });
    const errs: string[] = [];
    src.addEventListener("done", (e) => {
      const { code } = JSON.parse((e as MessageEvent).data);
      // 실패는 창으로 알립니다. 새 환경이 실패하면 보던 화면이 사라져 출력 칸도 같이 사라집니다.
      if (code !== 0) say(`${label} 실패`, <pre className="whitespace-pre-wrap text-[12px]">{errs.slice(-4).join("\n") || `exit ${code}`}</pre>);
      if (code !== 0 && slot !== null) setFailedJob({ slot, code });
      append({ text: code === 0 ? "— 완료 —" : `— 실패 (exit ${code}) —`, kind: code === 0 ? "meta" : "err" });
      src.close(); es.current = null; watching.current = null; setJob(null); load();
      // 🔴 **자동으로 로그로 넘어가지 않습니다.** 예전엔 400ms 뒤에 전체 로그가 덮어썼는데,
      //    진단과 안전 검사는 **그 출력을 읽는 것이 목적**이라 볼 수가 없었습니다.
      //    돌아가는 길은 왼쪽 목록에 늘 있습니다.
    });
    // 🔴 **`done` 이 안 올 수도 있습니다.** 관제가 재시작하거나 작업이 만료되면 그렇습니다.
    //    여기서 안 치우면 `job` 이 영영 안 풀려 화면 전체가 「작업 중」으로 굳습니다 --
    //    누른 적도 없는 「띄웁니다」가 계속 돌았습니다.
    src.onerror = () => {
      src.close();
      if (es.current === src) es.current = null;
      watching.current = null;
      setJob(null);
      append({ text: "— 작업 소식 끊김 —", kind: "err" });
    };
  }

  async function fire(v: PostEnvActionMutationVariables, label: string) {
    // 응답 전부터 이 환경이 작업 중입니다 — 안 그러면 아직 목록에 없는 새 환경을 「사라졌다」며 다른 데로 옮깁니다.
    setJob(v.slot); setFailedJob(null);
    try { watchJob((await envAction.mutateAsync(v)).jobId, v.slot, label); }
    catch (e) { setJob(null); const f = failText(e); say(f.title, f.body); }
  }

  const freeSlots = [...Array(state.maxSlot)].map((_, i) => i + 1)
    .filter((n) => !state.slots.some((e) => e.slot === n));

  // 첫 화면은 **돌고 있는 것**입니다. 하나도 없으면 「새 환경」으로 엽니다.
  React.useEffect(() => {
    if (view || loading) return;
    setView(state.slots.length ? { kind: "env", slot: state.slots[0].slot } : { kind: "new" }, true);
  }, [state, loading, view]);

  // 보던 환경이 사라지면(내렸으면) 다른 데로 옮깁니다. 띄우는 중이거나 방금 실패한 환경은 그 자리에 둡니다.
  React.useEffect(() => {
    if (view?.kind !== "env") { if (failedJob) setFailedJob(null); return; }
    if (failedJob && failedJob.slot !== view.slot) setFailedJob(null);
    if (!loading && job !== view.slot && failedJob?.slot !== view.slot && !state.slots.some((e) => e.slot === view.slot)) {
      setView(state.slots.length ? { kind: "env", slot: state.slots[0].slot } : { kind: "new" }, true);
    }
  }, [state, view, loading, job, failedJob]);

  // 환경을 고르면 그 환경의 전체 로그를 바로 흘립니다 — **빈 칸을 보여 주지 않습니다.**
  // 주소로 바로 열면 상태를 읽기 전이라 목록이 비어 있습니다. 있는 것을 확인한 뒤에 붙습니다.
  const shownSlot = view?.kind === "env" ? view.slot : null;
  const shownUp = shownSlot !== null && state.slots.some((e) => e.slot === shownSlot);
  React.useEffect(() => {
    if (shownSlot === null || !shownUp || job !== null) return;
    tailLogs(shownSlot, "");
    return () => { es.current?.close(); es.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownSlot, shownUp]);

  async function act(slot: number, a: string) {
    const env = state.slots.find((e) => e.slot === slot);
    if (!env) return;
    if (a === "ports") {
      return say(`${env.name} 주소`, (
        <div className="num flex flex-col gap-1 text-[13px]">
          {env.host && <div>바깥 <span className="text-ink">https://{env.host}</span></div>}
          {Object.entries(env.ports).map(([k, v]) => (
            <div key={k}><span className="text-faint">{k}</span> localhost:{v}</div>
          ))}
        </div>
      ));
    }
    if (a === "down") {
      // 되돌릴 수 없습니다. **무엇을 잃는지**를 적습니다 — "정말?" 만 물으면 아무도 안 읽습니다.
      const go = await confirm<boolean>({
        title: `${env.name} 내리기`,
        body: (<>삭제: postgres 볼륨 · 녹음 임시 파일 · 큐 메시지 · 노브 설정 · <b className="font-semibold text-ink">복구 불가</b></>),
        choices: [
          { label: "그만두기", value: false, variant: "outline" },
          { label: "내리기", value: true, variant: "destructive" },
        ],
      });
      if (!go) return;
    }
    const LABEL: Record<string, string> = {
      doctor: "진단", safety: "안전 검사", restart: "다시 시작", down: "내리기",
    };
    fire({ slot, action: a as PostEnvActionMutationVariables["action"], data: {} }, `${env.name} · ${LABEL[a] ?? a}`);
  }

  const qaRunning = qa?.running ?? [];

  async function runQa(slot: number, entry: ComboEntry) {
    const env = state.slots.find((e) => e.slot === slot);
    const d = env?.deployment;
    const waits = qaRunning.length + (qa?.queue.length ?? 0) > 0;
    const go = await confirm<boolean>({
      title: `${waits ? "대기열" : "실행"} · env-00${slot} · ${entry.label}`,
      wide: "xl",
      body: (<>Soniox · pyannote · LLM 실제 호출 · <b className="text-ink">과금</b>
        {entry.estimateMs ? <> · 예상 <b className="num text-ink">{fmtDur(entry.estimateMs)}</b></> : null}</>),
      detail: (
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-y border-line py-2 text-[12.5px]">
            <dt className="tag self-center">대상</dt>
            <dd className="num text-body">env-00{slot}{env?.host && <span className="text-faint"> · {env.host}</span>}</dd>
            <dt className="tag self-center">배포</dt>
            <dd className="num text-body">{d ? <><Id id={d.id} /> <span className="text-faint">· {d.action} · <When iso={d.started_at} /></span></> : "—"}</dd>
            <dt className="tag self-center">SHA</dt>
            <dd>{d ? <Shas sha={{ server: d.act_server, ai: d.act_ai, web: d.act_web }} className="text-[12px]" /> : "—"}</dd>
            <dt className="tag self-center">데이터</dt>
            <dd className="text-body"><Id id={env?.dataGen} /></dd>
            {waits && <><dt className="tag self-center">앞</dt>
              <dd className="num text-body">{qaRunning.length} 도는 중 · {qa?.queue.length ?? 0} 대기</dd></>}
          </dl>
          <FlowDiagram entry={entry} compact />
        </div>
      ),
      // 포커스는 「그만두기」에. 엔터 한 번이 돈입니다.
      choices: [
        { label: "그만두기", value: false, variant: "default" },
        { label: waits ? "대기열에 넣기 · 과금" : "실행 · 과금", value: true, variant: "destructive" },
      ],
    });
    if (!go) return;
    try { await qaRun.mutateAsync({ data: { slot, combo: entry.name } }); }
    catch (e) { const f = failText(e); say(f.title, f.body); }
  }

  async function cancelQa(id: string, queued: boolean) {
    const go = queued || await confirm<boolean>({
      title: "QA 취소",
      body: <>기록: <b className="text-ink">끊김</b></>,
      choices: [
        { label: "계속 돌리기", value: false, variant: "default" },
        { label: "취소", value: true, variant: "destructive" },
      ],
    });
    if (!go) return;
    try { await qaCancel.mutateAsync({ data: { id } }); }
    catch (e) { const f = failText(e); say(f.title, f.body); }
  }

  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  const age = lastOk ? Math.round((Date.now() - lastOk) / 1000) : null;
  const stale = age !== null && age >= 10;
  const fresh = age === null ? "못 읽음" : age < 10 ? "방금" : `${age}초 전`;
  const cur = view?.kind === "env" ? state.slots.find((e) => e.slot === view.slot) : undefined;

  return (
    <>
      <HoverTip />
      <Shell
        envs={state.slots} host={host}
        view={view ?? { kind: "new" }} onView={setView}
        onNew={() => setView({ kind: "new" })}
        fresh={fresh} stale={stale} onRefresh={load} qaRunning={qaRunning.length} qaQueued={qa?.queue.length ?? 0}>

        {offline ? (
          <div className="grid place-items-center px-6">
            <div className="num text-[15px] font-semibold text-bad">관제 응답 없음</div>
          </div>
        ) : loading ? (
          <Skeleton kind={view?.kind ?? ""} />
        ) : view?.kind === "qa" ? (
          <Screen resetKey="qa" fallback={<Skeleton kind="qa" />}>
            <QaView envs={state.slots} qa={qa} onRun={runQa} onCancel={cancelQa} onOpen={(id) => setView({ kind: "qa-run", id })}
              cause={view.cause} flow={view.flow}
              onCause={(cause) => setView({ ...view, cause })} onFlow={(flow) => setView({ ...view, flow })} />
          </Screen>
        ) : view?.kind === "qa-run" ? (
          <Screen resetKey={`run:${view.id}`} fallback={<Skeleton kind="qa-run" />}>
            <QaRunView key={view.id} id={view.id} tab={view.tab} onBack={goBack}
              at={view.at} shot={view.shot} sync={view.sync} t={view.t}
              onQuery={(q, push) => setView({ ...view, ...q }, !push)}
              base={view.base} onBase={(base) => setView({ ...view, base })}
              onIdent={openIdent} onOpen={(id) => setView({ kind: "qa-run", id })}
              onRerun={async (slot, combo) => {
                const entry = (await qc.fetchQuery(getGetQaCatalogQueryOptions({ slot }))).combos.find((c) => c.name === combo);
                if (!entry) return say("조합 없음", combo);
                if (!state.slots.some((e) => e.slot === slot)) return say("환경 없음", `env-00${slot}`);
                runQa(slot, entry);
              }} />
          </Screen>
        ) : view?.kind === "ident" ? (
          <Screen resetKey={`ident:${view.id}`} fallback={<Skeleton kind="ident" />}>
            <IdentView key={view.id} id={view.id} onBack={goBack}
              onOpen={(id) => setView({ kind: "qa-run", id })} onIdent={openIdent} />
          </Screen>
        ) : view?.kind === "activity" ? (
          <div className="thin-scroll min-h-0 overflow-y-auto"><Activity rows={audit} err={state.auditErr ?? undefined} /></div>
        ) : view?.kind === "new" ? (
          <div className="thin-scroll min-h-0 overflow-y-auto">
            <Screen resetKey="new" fallback={<Skeleton kind="new" />}>
            <NewEnvView slots={freeSlots} host={host} job={job} domain={state.domain}
              onUp={(slot, p) => {
                setView({ kind: "env", slot });
                fire({ slot, action: "up", data: { refs: p.refs, origin: "public", fake: p.fake as EnvActionBody["fake"], env: p.env } },
                  `env-00${slot} · 조립 중`);
              }} />
            </Screen>
          </div>
        ) : cur ? (
          <EnvView env={cur} working={job === cur.slot} pick={pick} jobLabel={jobLabel}
            tab={view?.kind === "env" ? view.tab : undefined} onTab={(tab) => setView({ kind: "env", slot: cur.slot, tab })}
            onPick={(svc) => tailLogs(cur.slot, svc)} lines={lines}
            onAct={(a) => act(cur.slot, a)} onIdent={openIdent} onOpenRun={(id) => setView({ kind: "qa-run", id })} />
        ) : view?.kind === "env" && (job === view.slot || failedJob?.slot === view.slot) ? (
          <EnvPending slot={view.slot} code={job === view.slot ? null : failedJob!.code} label={jobLabel} lines={lines} />
        ) : null}
      </Shell>

      <Confirm spec={ask} />
    </>
  );
}
