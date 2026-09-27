import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LogPane, type Line } from "@/components/LogPane";
import { Dot, fmtSize } from "@/components/Meter";
import { identColor, slotColor } from "@/lib/palette";
import type { Env, Svc } from "@/lib/lab";
import { LABEL, done, envState, envUptime, failed, fmtUptime, memPair, parked } from "@/lib/lab";
import { cn } from "@/lib/utils";
import { useGetDeploys, useGetIdent } from "@/api/gen";
import { ConfigTable, deployDiff } from "@/components/Flow";
import { Id, When } from "@/components/Id";
import { Result } from "@/components/Qa";

const TONE = { run: "ok", busy: "warn", fail: "bad", idle: "idle" } as const;

/** `exited (0)` 를 그대로 내면 처음 보는 사람은 정상인지 사고인지 모릅니다 —
 *  마이그레이션은 **끝나면** exited 입니다. 한국어로 말합니다. */
function word(s: Svc): { t: string; tone: "ok" | "warn" | "bad" | "idle" } {
  if (done(s)) return { t: "완료", tone: "ok" };
  if (parked(s)) return { t: "미기동", tone: "idle" };
  if (failed(s)) return { t: s.health === "unhealthy" ? "고장" : `실패 ${s.exitCode ?? ""}`.trim(), tone: "bad" };
  if (s.health === "starting" || s.state === "created") return { t: "기동 중", tone: "warn" };
  if (s.state === "running") return { t: s.health === "healthy" ? "정상" : "실행 중", tone: "ok" };
  return { t: s.state, tone: "idle" };
}

/** 🔴 **도는 컨테이너의 이미지를 봅니다.** `.env` 에 적힌 것은 의도이고 도는 것은
 *  사실입니다 — `lab up` 이 중간에 실패하면 둘이 갈라집니다. web 은 배포 기록이 읽은 소스 HEAD 입니다. */
function combo(env: Env, svc: "server" | "ai" | "web") {
  // 40자 SHA 를 ref 로 줬으면 옆의 짧은 SHA 와 같은 말입니다 — 브랜치·PR 이름일 때만 냅니다.
  const raw = env.knobs[`LAB_REF_${svc.toUpperCase()}`] || null;
  const ref = raw && /^[0-9a-f]{40}$/.test(raw) ? null : raw;
  if (svc === "web") {
    const wt = /worktrees?\//.test(env.knobs.WEB_SOURCE ?? "");
    return { ref: wt ? ref : null, sha: env.deployment?.act_web?.slice(0, 8) ?? null, local: !wt };
  }
  const img = env.services.find((s) => s.name === svc)?.image ?? "";
  const ecr = img.includes(".dkr.ecr.");
  return { ref, sha: ecr ? (img.split(":").pop() ?? "").slice(0, 8) : null, local: !ecr };
}

/** 바깥을 가짜로 세운 것만 이름으로 말합니다 -- **기본이 진짜**라 안 적힌 것이 진짜입니다. */
const FAKE = { pyannote: "화자 분리", soniox: "실시간 전사", llm: "모델 호출" } as const;
const fakeList = (env: Env) =>
  (env.knobs.LAB_FAKE ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** 🔵 띄울 때 준 저장소별 환경변수. 넣어 놓고 볼 데가 없으면 「무엇으로 띄웠더라」를
 *  컨테이너를 뒤져서 알아내야 합니다. 평소엔 **칩 하나**이고, 누르면 값까지 폅니다 --
 *  띠는 한 줄이어야 해서(카드로 만들면 로그를 밀어냅니다) 값은 접어 둡니다. */
function Custom({ svc, kv }: { svc: string; kv: Record<string, string> }) {
  const keys = Object.keys(kv);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${svc} 에 준 환경변수 ${keys.length}개 보기`}
        className="num cursor-pointer text-[11.5px] text-dim underline decoration-line underline-offset-2 hover:text-ink">
        env {keys.length}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[340px] p-3">
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1">
          {keys.map((k) => (
            <React.Fragment key={k}>
              <dt className="num truncate text-[12px] text-dim" data-tip={k}>{k}</dt>
              <dd className="num truncate text-right text-[12px] text-ink" data-tip={kv[k]}>
                {kv[k] || <span className="text-faint">빈 값</span>}
              </dd>
            </React.Fragment>
          ))}
        </dl>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EnvView({
  env, working, pick, jobLabel, onPick, lines, onAct, onIdent, onOpenRun, tab, onTab,
}: {
  env: Env; working: boolean;
  tab?: "deploy";                     // 오른쪽 칸 — 없으면 로그
  onTab: (tab: "deploy" | undefined) => void;
  pick: string;                       // "" = 전체
  jobLabel: string | null;            // 작업 출력을 보고 있으면 그 이름
  onPick: (service: string) => void;
  lines: Line[];
  onAct: (a: string) => void;
  onIdent?: (id: string) => void;
  onOpenRun?: (id: string) => void;
}) {
  const st = working ? "busy" : envState(env);
  const used = env.services.reduce((a, s) => a + (memPair(s.mem)?.used ?? 0), 0);
  const limit = env.services.reduce((a, s) => a + (memPair(s.mem)?.limit ?? 0), 0);
  const up = envUptime(env);
  const bad = env.services.filter(failed);
  const pct = limit ? Math.min(100, (used * 100) / limit) : 0;

  return (
    <div className="thin-scroll grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)] overflow-y-auto md:overflow-hidden">

      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <span className="size-2 rounded-full" style={{ background: slotColor(env.slot) }} />
        <h1 className="num text-[17px] font-semibold text-ink">{env.name}</h1>
        <span className={cn("text-[12.5px] font-medium", st === "fail" ? "text-bad" : st === "run" ? "text-ok" : "text-warn")}>
          {working ? "작업 중" : LABEL[st]}
        </span>
        <span className="num text-[12.5px] text-faint">
          {env.running}/{env.total}{up && ` · ${fmtUptime(up)}째`}
        </span>
        {env.host && (
          <a href={`https://${env.host}`} target="_blank" rel="noreferrer"
            className="num inline-flex min-w-0 items-center gap-1 truncate text-[12.5px] text-body hover:text-ink hover:underline">
            {env.host}
          </a>
        )}

        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => onAct("doctor")} loading={working} aria-label="진단">
          진단
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onAct("safety")} aria-label="안전 검사">
          안전 검사
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="더 많은 작업"
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => onAct("restart")}>다시 시작</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAct("ports")}>포트 보기</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => onAct("down")}>
              내리기 · 데이터 삭제
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {/* 띠는 한 줄 — 카드로 만들면 로그를 밀어냅니다. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 border-b border-line px-4 py-2 md:px-5">
        {(["server", "ai", "web"] as const).map((svc) => {
          const c = combo(env, svc);
          const kv = env.custom?.[svc];
          return (
            <span key={svc} className="flex items-baseline gap-2">
              <span className="tag">{svc}</span>
              <span className="num text-[12.5px]">
                {c.local ? <span className="text-warn">로컬</span> : (<>
                  {c.ref && <span className="mr-1.5 text-ink">{c.ref}</span>}
                  <span className="text-body">{c.sha ?? "—"}</span>
                  {!!env.behind[svc] && <span className="ml-1.5 text-dim" data-tip={`dev 최신보다 ${env.behind[svc]} 뒤`}>↓{env.behind[svc]}</span>}
                </>)}
              </span>
              {kv && Object.keys(kv).length > 0 && <Custom svc={svc} kv={kv} />}
            </span>
          );
        })}

        <span className="flex-1" />
        <span className="flex items-center gap-2.5">
          <span className="tag">램</span>
          <span className="hidden h-1.5 w-20 overflow-hidden rounded-full sm:block bg-sunk ring-1 ring-inset ring-line-soft">
            <span className="block h-full transition-[width] duration-500"
              style={{ width: `${pct}%`,
                background: pct > 85 ? "var(--lab-bad)" : pct > 70 ? "var(--lab-warn)" : slotColor(env.slot) }} />
          </span>
          <span className="num text-[12.5px] text-dim">
            <b className="font-semibold text-ink">{fmtSize(used)}</b>
            {limit ? <> / {fmtSize(limit)}</> : null}
          </span>
        </span>
      </div>

      <div className="grid md:min-h-0 md:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="thin-scroll flex flex-col border-b border-line md:min-h-0 md:overflow-y-auto md:border-r md:border-b-0">
          {bad.length > 0 && (
            <button onClick={() => onPick(bad[0].name)}
              className="num cursor-pointer border-b border-line-soft px-4 py-2 text-left text-[12.5px] text-bad hover:bg-secondary/45">
              {bad.map((s) => s.name).join(" · ")} 멈춤
            </button>
          )}

          <button onClick={() => { onPick(""); onTab(undefined); }}
            className={cn("relative flex h-9 shrink-0 items-center border-b border-line-soft px-4 text-left text-[13px] transition-colors",
              pick === "" ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/55")}>
            {pick === "" && <span className="absolute top-0 bottom-0 left-0 w-[2px]" style={{ background: "var(--lab-ink)" }} />}
            전체
          </button>
          {env.services.map((s) => {
            const w = word(s);
            const m = memPair(s.mem);
            const on = pick === s.name;
            return (
              <button key={s.name} onClick={() => { onPick(s.name); onTab(undefined); }}
                className={cn("relative grid shrink-0 grid-cols-[10px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 border-b border-line-soft px-4 py-2 text-left transition-colors",
                  on ? "bg-secondary" : "hover:bg-secondary/45")}>
                {/* 고른 줄만 강조색 막대. 색 규칙 그대로 -- 강조색은 「고른 것」 전용입니다. */}
                {on && <span className="absolute top-0 bottom-0 left-0 w-[2px]"
                  style={{ background: "var(--lab-ink)" }} />}
                <Dot tone={w.tone} pulse={w.tone === "warn"} />
                {/* 🔴 **이름이 곧 색입니다.** 로그의 `fake-soniox-1 |` 앞머리와 같은 색이라
                    한 번 익히면 로그만 보고 누구 말인지 압니다. 점(상태)과는 자리가
                    달라서 안 섞입니다 -- 색은 「무엇인지」, 점은 「어떤지」입니다. */}
                <span className="num truncate text-[13px] font-medium"
                  style={{ color: identColor(s.name), opacity: on ? 1 : .82 }}>{s.name}</span>
                <span className={cn("num text-[11.5px]",
                  w.tone === "bad" ? "text-bad" : w.tone === "warn" ? "text-warn" : "text-faint")}>{w.t}</span>
                <span />
                {/* 🔴 한도를 못 읽으면 막대를 안 그립니다 — 0% 는 「여유롭다」는 거짓말입니다. */}
                {m ? (
                  <span className="h-1 overflow-hidden rounded-full bg-sunk">
                    <span className="block h-full"
                      style={{ width: `${Math.min(100, m.pct)}%`,
                        background: m.pct > 85 ? "var(--lab-bad)" : m.pct > 65 ? "var(--lab-warn)" : "var(--lab-idle)" }} />
                  </span>
                ) : <span />}
                <span className="num text-right text-[11px] text-faint">{m ? fmtSize(m.used) : ""}</span>
              </button>
            );
          })}
        </aside>

        <div className="grid h-[70vh] grid-rows-[auto_minmax(0,1fr)] md:h-auto md:min-h-0">
          <div className="flex items-center gap-1 border-b border-line px-3 py-1.5">
            {([[undefined, "로그"], ["deploy", "배포"]] as const).map(([k, t]) => (
              <button key={t} onClick={() => onTab(k)}
                className={cn("shrink-0 cursor-pointer rounded-[5px] px-2.5 py-1 text-[12.5px] transition-colors",
                  tab === k ? "bg-secondary text-ink" : "text-dim hover:text-body")}>
                {t}
                {k && env.deployment?.status === "failed" && <span className="ml-1.5 text-bad">실패</span>}
              </button>
            ))}
          </div>
          {/* 로그는 숨기기만 합니다 — 찾기·따라가기 상태를 잃지 않게. */}
          <div className={cn("grid min-h-0", tab && "hidden")}>
            <LogPane
              title={jobLabel ?? (pick ? `${env.name} · ${pick}` : `${env.name} · 전체`)}
              lines={lines}
              // 작업 출력은 **실시간이 아닙니다** — 끝난 결과입니다. 배지를 달면 거짓말입니다.
              live={!jobLabel && !working && st !== "idle"} />
          </div>
          {tab === "deploy" && <CurrentDeploy env={env} onIdent={onIdent} onOpenRun={onOpenRun} />}
        </div>
      </div>
    </div>
  );
}

/** 지금 배포 하나 — 누가·언제, 데이터 세대, 바깥, 설정 표, 직전 대비, 이 배포 위의 QA.
 *  옛 배포는 배포 상세(식별자 링크)와 QA 실행 상세에서 엽니다. */
function CurrentDeploy({ env, onIdent, onOpenRun }: {
  env: Env; onIdent?: (id: string) => void; onOpenRun?: (id: string) => void;
}) {
  const d0 = env.deployment;
  const poll = { refetchInterval: 15000 };
  const { data: x } = useGetIdent(d0?.id ?? "", { query: { enabled: !!d0, ...poll } });
  const { data: rows } = useGetDeploys({ slot: env.slot, limit: 2 }, { query: poll });
  if (!d0) return <p className="px-4 py-3 text-[12.5px] text-faint">—</p>;
  const d = x?.kind === "deployment" ? x.deployment : null;
  // 직전은 같은 기간 안에서만 — 내렸다 다시 띄웠으면 앞 기간의 배포와 견주지 않습니다.
  const prev = rows?.[0]?.id === d0.id && rows[1]?.period === d0.period ? rows[1] : undefined;
  const diff = d && prev ? deployDiff(d, prev) : [];
  const runs = x?.runs.slice(0, 3) ?? [];
  const fakes = fakeList(env);
  const open = onIdent ? (id: string) => () => onIdent(id) : () => undefined;
  return (
    <section aria-label="지금 배포" className="thin-scroll flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-3 md:px-5">
      <dl className="grid grid-cols-[44px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[12.5px]">
        <dt className="tag self-center">배포</dt>
        <dd className="num flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <Id id={d0.id} className="text-ink" onOpen={onIdent && open(d0.id)} />
          <span className={d0.status === "failed" ? "text-bad" : "text-faint"}>{d0.status === "failed" ? "실패" : d0.action}</span>
          <span className="text-faint"><When iso={d0.started_at} /></span>
        </dd>
        <dt className="tag self-center">누가</dt>
        <dd className="num break-all text-body">{d0.actor ?? "—"}</dd>
        <dt className="tag self-center">데이터</dt>
        <dd><Id id={env.dataGen} className="text-body" onOpen={env.dataGen && onIdent ? open(env.dataGen) : undefined} /></dd>
        {/* 🔴 돈이 나가는 칸 — 기본이 진짜 업체 호출입니다. */}
        <dt className="tag self-center">바깥</dt>
        <dd>{fakes.length === 0 ? <span className="text-ink">진짜</span>
          : <><span className="text-warn">가짜 </span><span className="text-dim">{fakes.map((f) => FAKE[f as keyof typeof FAKE] ?? f).join(" · ")}</span></>}</dd>
      </dl>
      {d0.status === "failed" && d0.note && (
        <p role="alert" className="text-[12px] leading-snug text-bad">{d0.note}</p>
      )}
      {diff.length > 0 && prev && (
        <p className="num break-all text-[12px] leading-snug text-body">
          <span className="text-faint">직전 <Id id={prev.id} className="text-faint" onOpen={onIdent && open(prev.id)} /> 대비 </span>
          {diff.join(" · ")}
        </p>
      )}
      {d && <ConfigTable config={d.config} className="text-[12px]" />}
      {runs.length > 0 && (
        <div className="flex flex-col gap-1 pt-1">
          <h3 className="tag">이 배포의 QA</h3>
          {runs.map((r) => (
            <button key={r.id} type="button" onClick={() => onOpenRun?.(r.id)}
              className="flex min-w-0 cursor-pointer flex-col items-start rounded-[4px] py-0.5 text-left hover:bg-secondary/50">
              <span className="num text-[11.5px] text-dim"><When iso={r.at} /> · {r.id}</span>
              <Result r={r} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** 목록에 아직 없는(띄우는 중) 또는 컨테이너 없이 실패한 환경 — 작업 출력만. */
export function EnvPending({ slot, code, label, lines }: { slot: number; code: number | null; label: string | null; lines: Line[] }) {
  return (
    <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 md:px-5">
        <span className="size-2 rounded-full" style={{ background: slotColor(slot) }} />
        <h1 className="num text-[17px] font-semibold text-ink">env-00{slot}</h1>
        <span className={cn("text-[12.5px] font-medium", code === null ? "text-warn" : "text-bad")}>
          {code === null ? "띄우는 중" : `실패 · exit ${code}`}
        </span>
      </header>
      <div className="grid min-h-[60vh] md:min-h-0">
        <LogPane title={label ?? `env-00${slot}`} lines={lines} live={false} />
      </div>
    </div>
  );
}
