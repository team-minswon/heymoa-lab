import * as React from "react";
import { Shell, type View } from "@/components/Shell";
import { EnvView } from "@/components/EnvView";
import { NewEnvView } from "@/components/NewEnvView";
import { Activity } from "@/components/Activity";
import { LogDrawer, type Line } from "@/components/LogDrawer";
import { Confirm, type AskSpec } from "@/components/Confirm";
import type { Pick } from "@/components/NewEnv";
import { getAudit, getHost, getState, isFail, post } from "@/lib/api";
import { memPair, type AuditRow, type State } from "@/lib/lab";
import type { Host } from "@/lib/box";
import { useHistory } from "@/lib/useHistory";

const EMPTY: State = { slots: [], sets: [], domain: null, maxSlot: 9 };

export default function App() {
  const [state, setState] = React.useState<State>(EMPTY);
  const [host, setHost] = React.useState<Host | null>(null);
  const [audit, setAudit] = React.useState<AuditRow[]>([]);
  const [lastOk, setLastOk] = React.useState(0);
  const [offline, setOffline] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [view, setView] = React.useState<View | null>(null);
  const [ask, setAsk] = React.useState<AskSpec<any> | null>(null);
  const [job, setJob] = React.useState<number | null>(null);
  const [lines, setLines] = React.useState<Line[]>([]);
  const [tabs, setTabs] = React.useState<string[]>([]);
  const [tab, setTab] = React.useState("");
  const [drawer, setDrawer] = React.useState<null | { title: string; slot: number }>(null);
  const es = React.useRef<EventSource | null>(null);

  const confirm = React.useCallback(<T,>(spec: Omit<AskSpec<T>, "resolve">) =>
    new Promise<T | null>((resolve) => {
      setAsk({ ...spec, resolve: (v) => { setAsk(null); resolve(v as T | null); } } as AskSpec<any>);
    }), []);
  const say = React.useCallback((title: string, body: React.ReactNode) =>
    confirm<boolean>({ title, body, choices: [{ label: "확인", value: true, variant: "default" }] }), [confirm]);

  const load = React.useCallback(async () => {
    try {
      const s = await getState();
      setState(s); setLastOk(Date.now()); setOffline(false); setLoading(false);
      setAudit(await getAudit());
      setHost(await getHost());
    } catch {
      // 🔴 조용히 삼키면 **빈 화면이 「환경이 없나?」로 읽힙니다** — 실제로는 못 물어본 것입니다.
      setOffline(true); setLoading(false);
    }
  }, []);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);

  const freeSlot = [...Array(state.maxSlot)].map((_, i) => i + 1)
    .find((n) => !state.slots.some((e) => e.slot === n)) ?? null;

  // 첫 화면은 **돌고 있는 것**입니다. 하나도 없으면 「새 환경」으로 엽니다 —
  // 빈 본문을 보여 주고 사람이 왼쪽을 뒤지게 두지 않습니다.
  React.useEffect(() => {
    if (view || loading) return;
    setView(state.slots.length ? { kind: "env", slot: state.slots[0].slot } : { kind: "new" });
  }, [state, loading, view]);
  // 보던 환경이 사라지면(내렸으면) 다른 데로 옮깁니다.
  React.useEffect(() => {
    if (view?.kind === "env" && !loading && !state.slots.some((e) => e.slot === view.slot)) {
      setView(state.slots.length ? { kind: "env", slot: state.slots[0].slot } : { kind: "new" });
    }
  }, [state, view, loading]);

  const append = (l: Line) => setLines((p) => [...p.slice(-4000), l]);

  function watchJob(id: string, title: string, slot: number | null) {
    es.current?.close();
    setJob(slot); setLines([]); setTabs([]);
    setDrawer({ title, slot: slot ?? 0 });
    const src = new EventSource(`/api/job/${id}/stream`);
    es.current = src;
    src.addEventListener("line", (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      append({ text: d.text, kind: d.stream === "err" || /ERROR|Exception|✗|실패/.test(d.text) ? "err" : undefined });
    });
    src.addEventListener("done", (e) => {
      const { code } = JSON.parse((e as MessageEvent).data);
      append({ text: code === 0 ? "— 끝났습니다 —" : `— 실패했습니다 (exit ${code}) —`, kind: code === 0 ? "meta" : "err" });
      src.close(); es.current = null; setJob(null); load();
    });
  }

  const tailLogs = React.useCallback((slot: number, service: string) => {
    es.current?.close();
    setLines([]); setTab(service);
    setDrawer({ title: `env-00${slot} · ${service || "전체"}`, slot });
    // 🔴 **목록을 손으로 적지 않습니다.** 도커가 정본이니 도는 것에서 뽑습니다.
    const live = (state.slots.find((e) => e.slot === slot)?.services ?? [])
      .filter((x) => x.state === "running").map((x) => x.name);
    setTabs(["전체", ...live]);
    const src = new EventSource(`/api/env/${slot}/logs${service ? `?service=${encodeURIComponent(service)}` : ""}`);
    es.current = src;
    src.addEventListener("line", (e) => {
      const t = JSON.parse((e as MessageEvent).data).text as string;
      append({ text: t, kind: /ERROR|Exception|✗|실패/.test(t) ? "err" : /WARN|⚠|경고/.test(t) ? "warn" : undefined });
    });
    src.onerror = () => append({ text: "— 로그 연결이 끊겼습니다 —", kind: "meta" });
  }, [state]);

  const closeDrawer = React.useCallback(() => {
    es.current?.close(); es.current = null; setDrawer(null); setJob(null);
  }, []);

  async function fire(path: string, body: unknown, title: string, slot: number | null) {
    const r = await post(path, body);
    if (isFail(r)) { say(r.title, r.body); return; }
    watchJob(r.jobId, title, slot);
  }

  async function act(slot: number, a: string) {
    const env = state.slots.find((e) => e.slot === slot);
    if (!env) return;
    if (a === "ports") {
      return say(`${env.name} 의 주소`, (
        <div className="num flex flex-col gap-1 text-[12px]">
          {env.host && <div>바깥 <span className="text-[color:var(--lab-accent)]">https://{env.host}</span></div>}
          {Object.entries(env.ports).map(([k, v]) => (
            <div key={k}><span className="text-faint">{k}</span> localhost:{v}</div>
          ))}
        </div>
      ));
    }
    if (a === "down") {
      // 되돌릴 수 없습니다. **무엇을 잃는지**를 적습니다 — "정말?" 만 물으면 아무도 안 읽습니다.
      const go = await confirm<boolean>({
        title: `${env.name} 을 내립니다`,
        body: (<>같이 사라지는 것:<br />
          · postgres 볼륨 (회의·전사·분석 전부)<br />· 녹음 조각과 합본 임시 파일<br />
          · 큐에 남아 있던 메시지<br />· 이 환경의 노브 설정<br /><br />
          <b className="font-semibold text-ink">되돌릴 수 없습니다.</b></>),
        choices: [
          { label: "그만두기", value: false, variant: "outline" },
          { label: "내립니다", value: true, variant: "destructive" },
        ],
      });
      if (!go) return;
    }
    fire(`/api/env/${slot}/${a}`, {}, `${env.name} · ${a}`, slot);
  }

  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  // 🔴 매 렌더 새 객체를 돌려주면 4초 폴링이 1초마다 걷힙니다. useRef 로 고정합니다.
  const hist = useHistory();
  React.useEffect(() => {
    for (const e of state.slots) {
      hist.push(e.slot, e.services.reduce((b, s) => b + (memPair(s.mem)?.used ?? 0), 0));
    }
  }, [state, hist]);

  const age = lastOk ? Math.round((Date.now() - lastOk) / 1000) : null;
  const stale = age !== null && age >= 10;
  const fresh = age === null ? "못 물어봤습니다" : age < 10 ? "방금" : `${age}초 전`;
  const cur = view?.kind === "env" ? state.slots.find((e) => e.slot === view.slot) : undefined;

  return (
    <>
      <Shell
        envs={state.slots} host={host} domain={state.domain}
        view={view ?? { kind: "new" }} onView={setView}
        onNew={() => setView({ kind: "new" })}
        onLogs={() => {
          const slot = cur?.slot ?? state.slots[0]?.slot;
          if (slot) tailLogs(slot, "");
          else say("로그가 없습니다", "먼저 환경을 하나 띄우세요.");
        }}
        fresh={fresh} stale={stale} onRefresh={load}>

        {offline ? (
          <div className="mx-auto max-w-[520px] px-6 py-16 text-center">
            <div className="num text-[14px] font-semibold text-bad">관제에 못 물어봤습니다</div>
            <p className="mt-2 text-[12px] leading-relaxed text-dim">
              환경이 없는 것이 아니라 <b className="text-ink">확인을 못 한 것</b>입니다 —
              관제가 재시작 중일 수 있습니다. 4초마다 다시 봅니다.
            </p>
          </div>
        ) : loading ? (
          <div className="mx-auto max-w-[860px] px-6 py-6">
            <div className="h-[420px] animate-pulse rounded-panel border border-line bg-panel" />
          </div>
        ) : view?.kind === "activity" ? (
          <Activity rows={audit} err={state.auditErr} />
        ) : view?.kind === "new" ? (
          <NewEnvView slot={freeSlot} host={host} busy={job !== null}
            onUp={(slot, pick) => {
              setView({ kind: "env", slot });
              fire(`/api/env/${slot}/up`, { refs: pick }, `env-00${slot} 조립 중`, slot);
            }} />
        ) : cur ? (
          <EnvView env={cur} working={job === cur.slot} history={hist.get(cur.slot)}
            onAct={(a) => act(cur.slot, a)} onLogs={(svc) => tailLogs(cur.slot, svc ?? "")} />
        ) : null}
      </Shell>

      <LogDrawer open={!!drawer} title={drawer?.title ?? ""} tabs={tabs} tab={tab} lines={lines}
        onTab={(t) => drawer && tailLogs(drawer.slot, t)} onClose={closeDrawer} />
      <Confirm spec={ask} />
    </>
  );
}
