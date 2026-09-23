import * as React from "react";
import { ExternalLink, MoreHorizontal, RotateCw, ShieldCheck, Stethoscope, Trash2 } from "lucide-react";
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
import { getDeploys, type Deployment } from "@/lib/api";
import { Shas, when } from "@/components/Flow";
import { Id } from "@/components/Id";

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
        className="num cursor-pointer text-[11.5px] text-[color:var(--lab-accent)] hover:underline">
        env {keys.length}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[340px] p-3">
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1">
          {keys.map((k) => (
            <React.Fragment key={k}>
              <dt className="num truncate text-[12px] text-dim" title={k}>{k}</dt>
              <dd className="num truncate text-right text-[12px] text-ink" title={kv[k]}>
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
  env, working, pick, jobLabel, onPick, lines, onAct, onIdent,
}: {
  env: Env; working: boolean;
  pick: string;                       // "" = 전체
  jobLabel: string | null;            // 작업 출력을 보고 있으면 그 이름
  onPick: (service: string) => void;
  lines: Line[];
  onAct: (a: string) => void;
  onIdent?: (id: string) => void;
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
            className="num inline-flex min-w-0 items-center gap-1 truncate text-[12.5px] text-[color:var(--lab-accent)] hover:underline">
            {env.host}<ExternalLink className="size-3 shrink-0" />
          </a>
        )}

        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => onAct("doctor")} loading={working} aria-label="진단">
          <Stethoscope /><span className="hidden sm:inline">진단</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onAct("safety")} aria-label="안전 검사">
          <ShieldCheck /><span className="hidden sm:inline">안전 검사</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="더 많은 작업"
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => onAct("restart")}><RotateCw /> 다시 시작</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAct("ports")}>포트 보기</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => onAct("down")}>
              <Trash2 /> 내리기 · 데이터 삭제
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
                  <span className="text-ink">{c.ref ?? "ECR"}</span>
                  {c.sha && <span className="ml-1.5 text-faint">{c.sha}</span>}
                </>)}
              </span>
              {kv && Object.keys(kv).length > 0 && <Custom svc={svc} kv={kv} />}
            </span>
          );
        })}

        <span className="flex items-baseline gap-2">
          <span className="tag">배포</span>
          <span className="text-[12.5px]">
            <Id id={env.deployment?.id} className="text-ink" onOpen={env.deployment && onIdent ? () => onIdent(env.deployment!.id) : undefined} />
            {env.deployment?.status === "failed" && <span className="ml-1.5 text-bad">실패</span>}
          </span>
        </span>
        <span className="flex items-baseline gap-2">
          <span className="tag">데이터</span>
          <Id id={env.dataGen} className="text-[12.5px] text-body" onOpen={env.dataGen && onIdent ? () => onIdent(env.dataGen!) : undefined} />
        </span>

        {/* 🔴 돈이 나가는 칸 — 기본이 진짜 업체 호출입니다. */}
        <span className="flex items-baseline gap-2">
          <span className="tag">바깥</span>
          <span className="text-[12.5px]">
            {fakeList(env).length === 0
              ? <span className="text-ink">진짜</span>
              : (<>
                <span className="text-warn">가짜 </span>
                <span className="text-dim">
                  {fakeList(env).map((f) => FAKE[f as keyof typeof FAKE] ?? f).join(" · ")}
                </span>
              </>)}
          </span>
        </span>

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
          {env.deployment?.status === "failed" && (
            <div role="alert" className="border-b border-line-soft px-4 py-2 text-[12px] text-bad">
              배포 실패 · {env.deployment.note}
            </div>
          )}

          <button onClick={() => onPick("")}
            className={cn("relative flex h-9 shrink-0 items-center border-b border-line-soft px-4 text-left text-[13px] transition-colors",
              pick === "" ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/55")}>
            {pick === "" && <span className="absolute top-0 bottom-0 left-0 w-[2px]" style={{ background: "var(--lab-accent)" }} />}
            전체
          </button>
          {env.services.map((s) => {
            const w = word(s);
            const m = memPair(s.mem);
            const on = pick === s.name;
            return (
              <button key={s.name} onClick={() => onPick(s.name)}
                className={cn("relative grid shrink-0 grid-cols-[10px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 border-b border-line-soft px-4 py-2 text-left transition-colors",
                  on ? "bg-secondary" : "hover:bg-secondary/45")}>
                {/* 고른 줄만 강조색 막대. 색 규칙 그대로 -- 강조색은 「고른 것」 전용입니다. */}
                {on && <span className="absolute top-0 bottom-0 left-0 w-[2px]"
                  style={{ background: "var(--lab-accent)" }} />}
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
          <DeployTimeline slot={env.slot} current={env.deployment?.id ?? null} onIdent={onIdent} />
        </aside>

        <div className="grid h-[70vh] md:h-auto md:min-h-0">
        <LogPane
          title={jobLabel ?? (pick ? `${env.name} · ${pick}` : `${env.name} · 전체`)}
          lines={lines}
          // 작업 출력은 **실시간이 아닙니다** — 끝난 결과입니다. 배지를 달면 거짓말입니다.
          live={!jobLabel && !working && st !== "idle"} />
        </div>
      </div>
    </div>
  );
}

/** 이 슬롯의 배포 이력. 한 줄이 `lab up`·`restart` 한 번이고, SHA 는 **컨테이너에서 읽은 것**입니다.
 *  실패한 배포도 남습니다 — 그 위에서 돈 QA 를 가려내는 것이 이 목록의 목적입니다. */
function DeployTimeline({ slot, current, onIdent }: { slot: number; current: string | null; onIdent?: (id: string) => void }) {
  const [rows, setRows] = React.useState<Deployment[] | null>(null);
  React.useEffect(() => { getDeploys(slot).then(setRows); }, [slot, current]);
  return (
    <section aria-label="배포 이력" className="shrink-0 px-4 py-3">
      <h2 className="tag mb-2">배포 이력</h2>
      {!rows ? null : !rows.length ? (
        <p className="text-[12px] text-faint">없음</p>
      ) : (
        <ol className="relative flex flex-col gap-2.5 before:absolute before:top-1.5 before:bottom-1.5 before:left-[3.5px] before:w-px before:bg-line">
          {rows.map((d) => (
            <li key={d.id} className="relative flex gap-2.5">
              <Dot tone={d.status === "failed" ? "bad" : d.status === "starting" ? "warn" : d.ended_at ? "idle" : "ok"} className="mt-[5px]" />
              <div className="min-w-0 flex-1">
                <div className="num flex items-baseline gap-1.5 text-[12px]">
                  <Id id={d.id} className={d.ended_at ? "text-dim" : "text-ink"} onOpen={onIdent ? () => onIdent(d.id) : undefined} />
                  <span className="text-faint">{d.action}</span>
                  {!d.ended_at && <span className="text-[11px] text-[color:var(--lab-accent)]">지금</span>}
                  {d.status === "failed" && <span className="text-[11px] text-bad">실패</span>}
                  <span className="ml-auto text-[11px] text-faint">{when(d.started_at)}</span>
                </div>
                <Shas sha={{ server: d.act_server, ai: d.act_ai, web: d.act_web }} className="text-[11px]" />
                <div className="flex min-w-0 items-baseline gap-1.5 text-[11px] text-faint"><span className="truncate">{d.actor ?? "—"}</span>{d.data_gen_id && <Id id={d.data_gen_id} />}</div>
                {d.note && <div className={cn("text-[11px] leading-snug", d.status === "failed" ? "text-[color:var(--el-error-strong)]" : "text-faint")}>{d.note}</div>}
                {d.config && (
                  <details className="mt-0.5 text-[11px]">
                    <summary className="cursor-pointer text-dim hover:text-body">설정 <span className="num text-faint">{d.config_hash}</span></summary>
                    <dl className="num mt-1 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 text-[10.5px]">
                      <dt className="text-faint">compose</dt><dd className="truncate text-dim">{d.config.compose ?? "—"}</dd>
                      <dt className="text-faint">프로필</dt><dd className="truncate text-dim">{d.config.profiles || "—"}</dd>
                      <dt className="text-faint">가짜</dt><dd className="truncate text-dim">{d.config.fakes.join(",") || "—"}</dd>
                      {Object.entries(d.config.env).filter(([k]) => !/^PORT_|^LAB_ENV$/.test(k)).map(([k, v]) => (
                        <React.Fragment key={k}><dt className="truncate text-faint" title={k}>{k}</dt>
                          <dd className="truncate text-dim" title={v}>{v || "—"}</dd></React.Fragment>
                      ))}
                    </dl>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
