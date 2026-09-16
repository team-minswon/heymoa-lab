import * as React from "react";
import { Head, Recent, EmptySlots } from "@/components/Head";
import { RackUnit } from "@/components/RackUnit";
import { LogDrawer, type Line } from "@/components/LogDrawer";
import { Confirm, type AskSpec } from "@/components/Confirm";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getAudit, getState, isFail, post } from "@/lib/api";
import { ENV_MiB, KNOBS, MEM_TOTAL, memPair, type AuditRow, type State } from "@/lib/lab";

const EMPTY: State = { slots: [], sets: [], domain: null, maxSlot: 9 };

export default function App() {
  const [state, setState] = React.useState<State>(EMPTY);
  const [audit, setAudit] = React.useState<AuditRow[]>([]);
  const [open, setOpen] = React.useState<Set<number>>(new Set());
  const [lastOk, setLastOk] = React.useState(0);
  const [offline, setOffline] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [ask, setAsk] = React.useState<AskSpec<any> | null>(null);
  const [job, setJob] = React.useState<number | null>(null);
  const [lines, setLines] = React.useState<Line[]>([]);
  const [tabs, setTabs] = React.useState<string[]>([]);
  const [tab, setTab] = React.useState("");
  const [offer, setOffer] = React.useState<{ label: string; run: () => void } | null>(null);
  const [drawer, setDrawer] = React.useState<null | { title: string; slot: number }>(null);
  const es = React.useRef<EventSource | null>(null);
  const seen = React.useRef(new Set<number>());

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
      // 처음 보는 벌은 **열어 둡니다.** 한 벌만 있는데 접혀 있으면 빈 랙으로 보입니다.
      setOpen((prev) => {
        const next = new Set(prev);
        for (const e of s.slots) if (!seen.current.has(e.slot)) { seen.current.add(e.slot); next.add(e.slot); }
        return next;
      });
      setAudit(await getAudit());
    } catch {
      // 🔴 **조용히 삼키면 빈 화면이 남습니다.** 관제가 재시작 중일 때 정확히 그
      //    모양이고 「환경이 없나?」로 읽힙니다 — 실제로는 못 물어본 것입니다.
      setOffline(true); setLoading(false);
    }
    // 의존성이 없어야 4초 폴링이 안 굶습니다(useHistory 주석의 그 자리).
  }, []);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);

  const append = (l: Line) => setLines((p) => [...p.slice(-4000), l]);

  function watchJob(id: string, title: string, slot: number | null, onDone?: () => void) {
    es.current?.close();
    setJob(slot); setLines([]); setTabs([]); setOffer(null);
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
      if (code === 0) onDone?.();
    });
  }

  function tailLogs(slot: number, service: string) {
    es.current?.close();
    setLines([]); setOffer(null); setTab(service);
    setDrawer({ title: `env-00${slot} · ${service || "전체"}`, slot });
    // 🔴 **목록을 손으로 적지 않습니다.** `fake-soniox` 를 더하고 여기를 빼먹은 적이
    //    있습니다 — 도커가 정본이니 **도는 것에서 뽑습니다.**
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

  async function fire(path: string, body: unknown, title: string, slot: number | null, onDone?: () => void) {
    const r = await post(path, body);
    if (isFail(r)) { say(r.title, r.body); return; }
    watchJob(r.jobId, title, slot, onDone);
  }

  async function newEnv() {
    const free = [...Array(state.maxSlot)].map((_, i) => i + 1)
      .find((n) => !state.slots.some((e) => e.slot === n));
    if (!free) { say("자리가 없습니다", `${state.maxSlot}벌이 다 찼습니다. 하나 내리고 다시 누르세요.`); return; }
    // 🔴 **`confirm` 은 취소가 「안 띄움」이 아닙니다.** 예/아니오뿐이라 취소를 눌러도
    //    web 만 빠지고 **환경은 떴습니다.** 갈래 셋을 그대로 버튼 셋으로 냅니다.
    const web = await confirm<boolean>({
      title: `env-00${free} 를 띄웁니다`,
      body: (<>프론트(web)까지 같이 띄울지 고르세요.<br /><br />
        web 은 <b className="font-semibold text-ink">1,152 MiB</b> 로 시작해 자랍니다(상한 2,048).<br />
        환경 전체는 <b className="font-semibold text-ink">{ENV_MiB.toLocaleString()} MiB</b> 입니다(정점, web 제외).</>),
      choices: [
        { label: "그만두기", value: null as unknown as boolean, variant: "outline" },
        { label: "web 없이", value: false, variant: "outline" },
        { label: "web 까지", value: true, variant: "default" },
      ],
    });
    if (web === null) return;
    fire(`/api/env/${free}/up`, { web }, `env-00${free} 띄우는 중`, free);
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

  async function onKnob(slot: number, k: typeof KNOBS[number], v: string) {
    const env = state.slots.find((e) => e.slot === slot);
    if (!env) return;
    // 여러 키를 쓰는 노브는 한 번에 보냅니다 — 작업이 하나여야 재기동도 한 번입니다.
    const body = k.sets ? { sets: k.sets[v] } : { key: k.key, value: v };
    fire(`/api/env/${slot}/set`, body, `${env.name} · ${k.key}=${v}`, slot, () => {
      // 노브는 **다시 띄워야 반영됩니다.** 그 버튼이 이 화면에 있으니 여기서 내밉니다.
      setOffer({ label: "지금 다시 띄우기",
        run: () => fire(`/api/env/${slot}/restart`, {}, `${env.name} · restart`, slot) });
    });
  }

  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);
  // 램이 정합니다 — 슬롯이 남아도 램이 없으면 못 세웁니다. 450 MiB 는 박스 몫입니다.
  const used = state.slots.reduce((a, e) =>
    a + e.services.reduce((b, s) => b + (memPair(s.mem)?.used ?? 0), 0), 0);
  const fits = Math.min(
    state.maxSlot - state.slots.length,
    Math.max(0, Math.floor((MEM_TOTAL - used - 450) / ENV_MiB)),
  );
  const age = lastOk ? Math.round((Date.now() - lastOk) / 1000) : null;
  const fresh = age === null ? "아직 못 물어봤습니다" : age < 10 ? "방금 물어봤습니다" : `${age}초 전`;

  return (
    <>
      <div className={`mx-auto flex min-h-dvh max-w-[1180px] flex-col gap-3.5 px-5 py-6 sm:px-10
        ${drawer ? "pb-[calc(min(58vh,480px)+24px)]" : ""}`}>
        <Head domain={state.domain} fresh={fresh} stale={age !== null && age >= 10}
          onNew={newEnv} onRefresh={load} slots={state.slots} />

        {offline ? (
          <div className="rounded-panel border border-bad bg-panel px-5 py-10 text-center plate">
            <div className="font-mono text-[15px] font-semibold text-bad">관제에 못 물어봤습니다</div>
            <p className="mx-auto mt-2 max-w-[44ch] text-[12px] leading-relaxed text-label">
              환경이 없는 것이 아니라 <b className="font-semibold text-ink">확인을 못 한 것</b>입니다 —
              관제가 재시작 중일 수 있습니다. 4초마다 다시 봅니다.
            </p>
          </div>
        ) : loading ? (
          // 🔴 **첫 화면이 빈 화면이었습니다.** 「환경이 없나?」로 읽힙니다 — 뼈대를 먼저 둡니다.
          <div className="flex flex-col gap-3.5">
            {[0, 1].map((i) => <Skeleton key={i} className="h-[72px] rounded-panel" />)}
          </div>
        ) : !state.slots.length ? (
          <div className="rounded-panel border border-etch bg-panel px-5 py-12 text-center plate">
            <div className="font-mono text-[15px] font-semibold">랙이 비었습니다</div>
            <p className="mx-auto my-3 max-w-[46ch] text-[12px] leading-relaxed text-label">
              「＋ 새 환경」을 누르면 한 벌이 섭니다 — 첫 기동은 몇 분 걸립니다(gradle·uv 빌드).
              전부 가짜로 돌고 밖으로 아무것도 안 나갑니다.
            </p>
            <Button size="sm" onClick={newEnv}>＋ 새 환경</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {state.slots.map((e) => (
              <RackUnit key={e.slot} env={e} working={job === e.slot}
                open={open.has(e.slot)}
                onToggle={() => setOpen((p) => {
                  const n = new Set(p); n.has(e.slot) ? n.delete(e.slot) : n.add(e.slot); return n;
                })}
                act={(a) => act(e.slot, a)} onKnob={(k, v) => onKnob(e.slot, k, v)} />
            ))}
            <EmptySlots fits={fits} blocked={state.maxSlot - state.slots.length - fits} onNew={newEnv} />
          </div>
        )}

        <Recent rows={audit} onOpen={() => {
          setDrawer({ title: "운영 기록", slot: 0 }); setTabs([]); setOffer(null);
          es.current?.close(); es.current = null;
          setLines(audit.slice(0, 200).map((r) => ({
            text: `${r.at.slice(0, 19).replace("T", " ")}  ${(r.actor ?? "").padEnd(10)}  ` +
              `${r.action} ${(r.args ?? []).join(" ")}`.padEnd(34) +
              (r.exit === 0 ? "성공" : `실패 ${r.exit}`),
            kind: r.exit === 0 ? undefined : "err" as const,
          })));
        }} />

        {state.auditErr && (
          <div className="border-l-2 border-bad bg-bad/8 py-1.5 pl-2.5 text-[11px] text-label">
            운영 기록을 못 남기고 있습니다 ({state.auditErr}) — 여기서 한 일이 audit.jsonl 에 안 들어갑니다.
          </div>
        )}
      </div>

      <LogDrawer open={!!drawer} title={drawer?.title ?? ""} tabs={tabs} tab={tab} lines={lines}
        onTab={(t) => drawer && tailLogs(drawer.slot, t)} onClose={closeDrawer} action={offer} />
      <Confirm spec={ask} />
    </>
  );
}
