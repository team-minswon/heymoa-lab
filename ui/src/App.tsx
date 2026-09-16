import * as React from "react";
import { Plus, RefreshCw, BookOpen } from "lucide-react";
import { BoxBar } from "@/components/BoxBar";
import { EnvCard, EmptySlot } from "@/components/EnvCard";
import { NewEnv, type Pick } from "@/components/NewEnv";
import { LogDrawer, type Line } from "@/components/LogDrawer";
import { Confirm, type AskSpec } from "@/components/Confirm";
import { Button, LinkButton } from "@/components/ui/button";
import { getAudit, getHost, getState, isFail, post } from "@/lib/api";
import { ENV_MiB, memPair, type AuditRow, type State } from "@/lib/lab";
import type { Host } from "@/lib/box";
import { useHistory } from "@/lib/useHistory";
import { cn } from "@/lib/utils";

const EMPTY: State = { slots: [], sets: [], domain: null, maxSlot: 9 };
/** 자리는 아홉이지만 박스 램이 두 벌치입니다 — **보이는 자리도 둘**입니다. */
const VISIBLE = 2;

export default function App() {
  const [state, setState] = React.useState<State>(EMPTY);
  const [host, setHost] = React.useState<Host | null>(null);
  const [audit, setAudit] = React.useState<AuditRow[]>([]);
  const [lastOk, setLastOk] = React.useState(0);
  const [offline, setOffline] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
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
      // 🔴 **조용히 삼키면 빈 화면이 남습니다.** 관제가 재시작 중일 때 정확히 그
      //    모양이고 「환경이 없나?」로 읽힙니다 — 실제로는 못 물어본 것입니다.
      setOffline(true); setLoading(false);
    }
    // 의존성이 없어야 4초 폴링이 안 굶습니다.
  }, []);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);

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

  function tailLogs(slot: number, service: string) {
    es.current?.close();
    setLines([]); setTab(service);
    setDrawer({ title: `env-00${slot} · ${service || "전체"}`, slot });
    // 🔴 **목록을 손으로 적지 않습니다.** 도커가 정본이니 **도는 것에서 뽑습니다.**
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
  }

  const closeDrawer = React.useCallback(() => {
    es.current?.close(); es.current = null; setDrawer(null); setJob(null);
  }, []);

  async function fire(path: string, body: unknown, title: string, slot: number | null) {
    const r = await post(path, body);
    if (isFail(r)) { say(r.title, r.body); return; }
    watchJob(r.jobId, title, slot);
  }

  async function newEnv(slot?: number) {
    const free = slot ?? [...Array(state.maxSlot)].map((_, i) => i + 1)
      .find((n) => !state.slots.some((e) => e.slot === n));
    if (!free) { say("자리가 없습니다", "하나 내리고 다시 누르세요."); return; }
    // 🔴 **고른 것을 그대로 들고 갑니다.** 예전에는 「web 까지?」 하나만 묻고 나머지는
    //    작업 트리를 굽게 두었습니다 — 어느 버전이 뜬 것인지 화면이 말을 못 했습니다.
    const pick: Pick = { server: "dev", ai: "dev", web: "local" };
    const go = await confirm<boolean>({
      title: `env-00${free} 를 조립합니다`,
      wide: true,
      body: <NewEnv pick={pick} />,
      choices: [
        { label: "그만두기", value: false, variant: "outline" },
        { label: "띄웁니다", value: true, variant: "default" },
      ],
    });
    if (!go) return;
    fire(`/api/env/${free}/up`, { refs: pick }, `env-00${free} 조립 중`, free);
  }

  async function act(slot: number, a: string) {
    const env = state.slots.find((e) => e.slot === slot);
    if (!env) return;
    if (a === "logs") return tailLogs(slot, "");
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

  async function ports(slot: number) {
    const env = state.slots.find((e) => e.slot === slot);
    if (!env) return;
    say(`${env.name} 의 주소`, (
      <div className="num flex flex-col gap-1 text-[12px]">
        {env.host && <div>바깥 <span className="text-[color:var(--lab-accent)]">https://{env.host}</span></div>}
        {Object.entries(env.ports).map(([k, v]) => (
          <div key={k}><span className="text-faint">{k}</span> localhost:{v}</div>
        ))}
      </div>
    ));
  }

  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  // 🔴 **매 렌더 새 객체를 돌려주면 4초 폴링이 1초마다 걷힙니다.** useRef 로 고정합니다.
  const hist = useHistory();
  const envMem = state.slots.map((e) => ({
    slot: e.slot, name: e.name,
    mem: e.services.reduce((b, s) => b + (memPair(s.mem)?.used ?? 0), 0),
  }));
  React.useEffect(() => {
    for (const e of envMem) hist.push(e.slot, e.mem);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, hist]);

  const age = lastOk ? Math.round((Date.now() - lastOk) / 1000) : null;
  const stale = age !== null && age >= 10;
  const shown = Math.max(VISIBLE, ...state.slots.map((e) => e.slot));
  const free = host ? Math.max(0, host.mem.total - host.mem.used) : ENV_MiB;

  return (
    <>
      <div className={cn("mx-auto flex min-h-dvh max-w-[1180px] flex-col gap-4 px-4 py-5 sm:px-7",
        drawer && "pb-[calc(min(58vh,480px)+28px)]")}>

        {/* ── 여기가 무엇인지 한 줄로 말합니다. 처음 온 사람은 이 줄로 방향을 잡습니다. ── */}
        <header className="flex flex-wrap items-start gap-x-4 gap-y-3 pt-1">
          <div className="min-w-0 flex-1">
            <h1 className="num text-[17px] font-semibold tracking-[.01em] text-ink">heymoa 랩</h1>
            <p className="mt-1 max-w-[62ch] text-[12px] leading-relaxed text-dim">
              저장소 셋(<span className="num">server · ai · web</span>)의 브랜치를 골라
              <b className="text-ink"> heymoa 한 벌을 통째로</b> 띄우는 곳입니다.
              바깥 서비스(화자분리 · 전사 · LLM)는 전부 가짜로 돌고,
              밖으로 나가는 것은 S3 뿐입니다. 기계는 <b className="text-ink">EC2 한 대</b>라
              환경들이 그 램을 나눠 씁니다.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className={cn("num text-[11px]", stale ? "text-warn" : "text-faint")}>
              {age === null ? "아직 못 물어봤습니다" : age < 10 ? "방금 확인" : `${age}초 전`}
            </span>
            <Button size="icon-sm" variant="outline" onClick={load} aria-label="새로고침">
              <RefreshCw className={cn("size-3.5", stale && "text-warn")} />
            </Button>
            <LinkButton href="/docs" size="sm" variant="outline"><BookOpen /> 문서</LinkButton>
            <Button size="sm" onClick={() => newEnv()}
              disabled={state.slots.length >= state.maxSlot}><Plus /> 새 환경</Button>
          </div>
        </header>

        <BoxBar host={host} envMem={envMem} />

        {offline ? (
          <div className="rounded-panel border border-[color:var(--lab-bad)] bg-panel px-5 py-10 text-center">
            <div className="num text-[14px] font-semibold text-bad">관제에 못 물어봤습니다</div>
            <p className="mx-auto mt-2 max-w-[46ch] text-[12px] leading-relaxed text-dim">
              환경이 없는 것이 아니라 <b className="text-ink">확인을 못 한 것</b>입니다 —
              관제가 재시작 중일 수 있습니다. 4초마다 다시 봅니다.
            </p>
          </div>
        ) : loading ? (
          <div className="flex flex-col gap-4">
            {[0, 1].map((i) => (
              <div key={i} className="h-[260px] animate-pulse rounded-panel border border-line bg-panel" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {[...Array(shown)].map((_, i) => {
              const slot = i + 1;
              const env = state.slots.find((e) => e.slot === slot);
              return env
                ? <EnvCard key={slot} env={env} working={job === slot} history={hist.get(slot)}
                    onAct={(a) => act(slot, a)} onOpen={() => ports(slot)} />
                : <EmptySlot key={slot} slot={slot} room={free >= ENV_MiB}
                    onNew={() => newEnv(slot)} />;
            })}
          </div>
        )}

        {/* 최근에 무슨 일이 있었나 — 누가 무엇을 눌렀는지가 여기 남습니다 */}
        {audit.length > 0 && (
          <section className="rounded-panel border border-line bg-panel px-4 py-3">
            <div className="tag mb-2">최근 작업</div>
            <div className="flex flex-col gap-1">
              {audit.slice(0, 6).map((r, i) => (
                <div key={i} className="grid grid-cols-[76px_minmax(0,1fr)_52px] gap-2.5 text-[11px]">
                  <span className="num text-faint">{r.at.slice(11, 19)}</span>
                  <span className="num truncate text-dim">{r.action} {(r.args ?? []).join(" ")}</span>
                  <span className={cn("num text-right", r.exit === 0 ? "text-faint" : "text-bad")}>
                    {r.exit === 0 ? "성공" : `실패 ${r.exit}`}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {state.auditErr && (
          <div className="border-l-2 border-[color:var(--lab-bad)] py-1.5 pl-2.5 text-[11px] text-dim">
            운영 기록을 못 남기고 있습니다 ({state.auditErr}) — 여기서 한 일이 audit.jsonl 에 안 들어갑니다.
          </div>
        )}
      </div>

      <LogDrawer open={!!drawer} title={drawer?.title ?? ""} tabs={tabs} tab={tab} lines={lines}
        onTab={(t) => drawer && tailLogs(drawer.slot, t)} onClose={closeDrawer} />
      <Confirm spec={ask} />
    </>
  );
}
