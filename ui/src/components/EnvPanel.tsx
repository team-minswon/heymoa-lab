import * as React from "react";
import { Bar, Spark } from "@/components/Bar";
import { Button } from "@/components/ui/button";
import { envState, failed, done, parked, memPair, LABEL, type Env, type Svc } from "@/lib/lab";

const TONE = { run: "var(--ok)", busy: "var(--warn)", fail: "var(--bad)", idle: "var(--idle)" };

function uptime(iso: string | null) {
  if (!iso) return null;
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 0 || !Number.isFinite(s)) return null;
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}일 ${h}시간` : h ? `${h}시간 ${m}분` : `${m}분`;
}

/** 컨테이너 한 줄. **상태를 점 하나로, 사용량을 막대로.**
 *  `exited 0` 인 일회성과 일부러 안 띄운 것을 실패로 세지 않습니다. */
function Row({ s }: { s: Svc }) {
  const m = memPair(s.mem);
  const tone = failed(s) ? "var(--bad)"
    : done(s) ? "var(--dim)"
    : parked(s) ? "var(--idle)"
    : s.health === "starting" || s.state === "created" ? "var(--warn)"
    : s.state === "running" ? "var(--ok)" : "var(--idle)";
  return (
    <div className="grid grid-cols-[8px_92px_1fr_86px] items-center gap-2.5 py-[3px]">
      <span className="h-[7px] w-[7px] rounded-full" style={{ background: tone }} />
      <span className="num truncate text-[11.5px] text-dim">{s.name}</span>
      <Bar mem={s.mem} h={4} />
      <span className="num text-right text-[11px] text-faint">
        {m ? `${m.used.toLocaleString()} / ${m.limit.toLocaleString()}` : done(s) ? "끝남" : parked(s) ? "안 띄움" : "—"}
      </span>
    </div>
  );
}

export function EnvPanel({
  env, working, history, act, onLogs,
}: {
  env: Env; working: boolean; history: number[];
  act: (a: "up" | "down" | "restart" | "doctor" | "safety") => void;
  onLogs: () => void;
}) {
  const st = envState(env);
  const used = env.services.reduce((a, s) => a + (memPair(s.mem)?.used ?? 0), 0);
  const started = env.services
    .map((s) => s.startedAt).filter(Boolean)
    .sort()[0] as string | undefined;
  const up = st === "run" || st === "busy" ? uptime(started ?? null) : null;
  const combo = ["server", "ai", "web"]
    .map((k) => [k, env.knobs?.[`${k.toUpperCase()}_IMAGE`] ?? env.knobs?.[`${k.toUpperCase()}_SOURCE`]] as const)
    .map(([k, v]) => `${k}=${v ? String(v).split(":").pop()!.slice(0, 12) : "local"}`);

  return (
    <section className="card flex flex-col gap-3.5 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="h-2 w-2 rounded-full" style={{ background: TONE[st] }} />
        <span className="num text-[14px] font-semibold">{env.name}</span>
        <span className="text-[11.5px] text-dim">{LABEL[st]}</span>
        {up && <span className="num text-[11px] text-faint">· {up} 째</span>}
        <span className="num ml-auto text-[11px] text-faint">{env.running}/{env.total}</span>
      </div>

      {env.host && (
        <a href={`https://${env.host}`} target="_blank" rel="noreferrer"
          className="num truncate text-[11.5px] text-accent hover:underline">{env.host}</a>
      )}

      {/* 무엇을 조합해 띄운 것인가 — 화면에 없으면 「지금 뭐가 도는지」를 모릅니다 */}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {combo.map((c) => <span key={c} className="num text-[10.5px] text-faint">{c}</span>)}
      </div>

      <div className="flex items-end gap-3">
        <div className="flex-1">
          <div className="tag mb-1">환경 램</div>
          <div className="num text-[22px] font-semibold leading-none">
            {used.toLocaleString()}<span className="ml-1 text-[11px] font-normal text-faint">MiB</span>
          </div>
        </div>
        <Spark data={history} />
      </div>

      <div className="rounded border border-line2 bg-sunk/40 px-2.5 py-2">
        {env.services.length
          ? env.services.map((s) => <Row key={s.name} s={s} />)
          : <div className="py-2 text-center text-[11.5px] text-faint">컨테이너가 없습니다</div>}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {st === "idle"
          ? <Button size="sm" disabled={working} onClick={() => act("up")}>띄우기</Button>
          : <Button size="sm" variant="outline" disabled={working} onClick={() => act("restart")}>다시 띄우기</Button>}
        <Button size="sm" variant="outline" disabled={working} onClick={onLogs}>로그</Button>
        <Button size="sm" variant="outline" disabled={working} onClick={() => act("doctor")}>진단</Button>
        <Button size="sm" variant="outline" disabled={working} onClick={() => act("safety")}>안전</Button>
        {st !== "idle" &&
          <Button size="sm" variant="destructive" className="ml-auto" disabled={working}
            onClick={() => act("down")}>내리기</Button>}
      </div>
    </section>
  );
}
