import * as React from "react";
import { ChevronRight, Copy, Check, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Lamp, Screw, Gauge } from "./Instrument";
import { Knobs, Hints } from "./Knobs";
import { cn } from "@/lib/utils";
import {
  counted, done, envState, envUptime, fmtUptime, KNOBS, LABEL, memPair, parked, ROLES,
  type Env, type Svc,
} from "@/lib/lab";

/** 여기 없는 이름은 「그 밖」으로 떨어지지 **사라지지 않습니다**
 *  (`ORDER` 배열에서 fake-soniox 를 빼먹은 적이 있습니다). */
function byRole(env: Env) {
  const b = ROLES.map((r) => ({ ...r, items: [] as Svc[] }));
  for (const s of env.services) (b.find((x) => x.has(s.name)) ?? b[b.length - 1]).items.push(s);
  return b.filter((x) => x.items.length);
}

const TONE: Record<string, string> = {
  run: "text-ok", busy: "text-warn", fail: "text-bad", idle: "text-dim",
};

/** 환경 한 벌 = 랙 1U 한 칸.
 *
 *  접히면 **한 줄**입니다 — 아홉 벌이 다 서도 한 화면에 들어옵니다.
 *  열면 계기·노브·버튼이 그 칸 **안에서** 아래로 자랍니다.
 *  🔴 버튼을 접힌 줄에 안 답니다: 예전엔 여섯이 늘 늘어서 있었고 「내리기」가
 *     「로그」 옆에 같은 크기로 있었습니다. */
export function RackUnit({
  env, open, onToggle, working, act, onKnob,
}: {
  env: Env; open: boolean; onToggle: () => void; working: boolean;
  act: (a: string) => void; onKnob: (k: typeof KNOBS[number], v: string) => void;
}) {
  const [copied, setCopied] = React.useState(false);
  const st = envState(env);
  const c = counted(env);
  const running = c.filter((x) => x.state === "running").length;
  const probes = env.reach ? [env.reach.server, env.reach.ai].filter(Boolean) : [];
  const ok = probes.filter((r) => r!.ok).length;
  const mem = env.services.reduce((a, s) => {
    const p = memPair(s.mem); return a + (p?.used ?? 0);
  }, 0);
  const upAt = envUptime(env);
  const addr = env.host ? `https://${env.host}` : `http://localhost:${env.ports.server ?? ""}`;
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  // uptime 은 **초마다 흐릅니다.** 4초 폴링에 맡기면 멈춘 시계처럼 보입니다.
  React.useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);

  const Readout = ({ label, value, unit, tone }: {
    label: string; value: React.ReactNode; unit?: string; tone?: string;
  }) => (
    <div className="min-w-0">
      <div className="silk">{label}</div>
      <div className={cn("mt-0.5 font-mono text-[26px] font-semibold leading-none tabular-nums", tone)}>
        {value}{unit && <span className="ml-1 text-[11px] font-normal tracking-wide text-dim">{unit}</span>}
      </div>
    </div>
  );

  return (
    <div className={cn("grid grid-cols-[24px_minmax(0,1fr)_24px] rounded-panel border bg-panel plate",
      st === "fail" && "border-bad")}>
      {/* 왼쪽 귀 — 나사 둘과 상태 램프 */}
      {/* 귀에는 나사만. 램프는 제목 옆입니다 — 칸이 길어지면 귀의 램프는
          제목에서 멀어져 **무엇의 상태인지** 짝이 안 보입니다. */}
      <div className="flex flex-col items-center justify-between border-r border-etch2 py-[9px]">
        <Screw /><Screw />
      </div>

      <div className="min-w-0">
        {working && <div className="h-[3px] w-full lab-flow" />}

        <button onClick={onToggle}
          className={cn("grid w-full cursor-pointer grid-cols-1 items-center gap-4 px-4 py-[11px] text-left",
            "sm:grid-cols-[186px_minmax(0,1fr)]", (open || st === "fail") && "border-b border-etch2")}>
          <div className="flex items-center gap-2">
            <ChevronRight className={cn("size-3.5 shrink-0 text-dim transition-transform", open && "rotate-90")} />
            <Lamp state={st} />
            <div className="min-w-0">
              <div className="font-mono text-[15px] font-semibold tracking-[.01em]">{env.name}</div>
              <div className={cn("silk mt-[3px]", TONE[st])}>
                {LABEL[st]}{upAt ? ` · ${fmtUptime(upAt)}째` : ""}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-7 gap-y-3">
            <Readout label="컨테이너" tone={running < c.length ? "text-warn" : undefined}
              value={<>{running}<span className="text-[11px] font-normal text-dim"> / {c.length}</span></>} />
            <Readout label="램" value={mem} unit="MiB" />
            <Readout label="밖에서" tone={probes.length && ok < probes.length ? "text-bad" : undefined}
              value={probes.length ? `${ok}/${probes.length}` : "—"} />
            {(st === "run" || st === "busy") && (
              <div className="min-w-0">
                <div className="silk">주소</div>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-label">
                  <span className="truncate">{addr.replace(/^https?:\/\//, "")}</span>
                  <a href={addr} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()}
                     className="text-dim hover:text-ink"><ExternalLink className="size-3" /></a>
                  <span role="button" tabIndex={0} title="주소 복사"
                    className="cursor-pointer text-dim hover:text-ink"
                    onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(addr);
                      setCopied(true); setTimeout(() => setCopied(false), 900); }}>
                    {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                  </span>
                </div>
              </div>
            )}
          </div>
        </button>

        {open && (
          <div className="lab-in">
            {/* 계기 줄. 열한 개가 **한 줄에** 섭니다 — 제일 높은 것이 먼저 보입니다. */}
            {/* 🔴 **도커가 주는 순서를 그대로 쓰면 안 됩니다.** 실측에서 `server` 가
                오른쪽 끝에서 두 번째였습니다 — 제일 먼저 봐야 할 것이 fake 들 뒤로
                묻힙니다. 역할로 세우고 무리 사이만 띄웁니다. */}
            <div className="flex items-end gap-1.5 overflow-x-auto px-4 pb-3 pt-3.5">
              {byRole(env).map((g, gi) => (
                <React.Fragment key={g.id}>
                  {gi > 0 && <span className="mx-1 mb-6 h-12 w-px shrink-0 bg-etch" aria-hidden />}
                  {g.items.map((s) => {
                    const p = memPair(s.mem);
                    return (
                      <Gauge key={s.name} name={s.name}
                        used={p?.used ?? null} limit={p?.limit ?? null}
                        note={done(s) ? "끝남" : parked(s) ? "안 띄움" : p ? `${s.status}` : s.state} />
                    );
                  })}
                </React.Fragment>
              ))}
              {!env.services.length && <span className="py-4 text-label">컨테이너가 없습니다.</span>}
            </div>

            {/* 밖에서 — 🔴 `ai 200` 은 「ai 가 괜찮다」가 아닙니다. `/health` 가
                `{"status":"ok"}` 리터럴이라 DB 가 죽어도 200 입니다(L-87). */}
            {env.reach && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 pb-3 font-mono text-[11px] text-dim">
                <span className="silk">밖에서</span>
                {(["server", "ai"] as const).map((n) => {
                  const r = env.reach?.[n];
                  if (!r) return null;
                  return (
                    <span key={n}>{n}{" "}
                      <b className={cn("font-medium", r.ok ? "text-ink" : "text-bad")}>
                        {r.ok ? `${r.status} · ${r.ms}ms` : (r.why ?? r.status ?? "못 닿음")}
                      </b>
                      {n === "ai" && r.ok && <span className="text-dim"> 살아있음만</span>}
                    </span>
                  );
                })}
                {probes.some((r) => !r!.ok) &&
                  <span className="text-bad">컨테이너는 켜졌는데 밖에서 안 닿습니다 — 포트 매핑을 보세요</span>}
              </div>
            )}

            <div className="flex flex-wrap items-end gap-5 border-t border-etch2 px-4 py-3.5">
              <Knobs env={env} onSet={onKnob} />
              <div className="ml-auto flex flex-wrap gap-1.5">
                <Button variant="outline" size="sm" onClick={() => act("logs")}>로그</Button>
                <Button variant="outline" size="sm" onClick={() => act("doctor")}>진단</Button>
                <Button variant="outline" size="sm" onClick={() => act("safety")}>안전</Button>
                <Button variant="outline" size="sm" onClick={() => act("smoke")}>연기</Button>
                <Button variant="outline" size="sm" onClick={() => act("restart")}>다시</Button>
                <Button variant="outline" size="sm" onClick={() => act("down")}
                  className="border-bad text-bad hover:bg-bad/10">내리기</Button>
              </div>
            </div>
          </div>
        )}

        <Hints env={env} state={st} />
      </div>

      <div className="flex flex-col items-center justify-between border-l border-etch2 py-[9px]">
        <Screw /><span /><Screw />
      </div>
    </div>
  );
}
