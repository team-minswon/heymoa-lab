import * as React from "react";
import { ExternalLink, MoreHorizontal, RotateCw, ShieldCheck, Stethoscope, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
 *  사실입니다 — `lab up` 이 중간에 실패하면 둘이 갈라집니다. */
function combo(env: Env, svc: "server" | "ai" | "web") {
  const ref = env.knobs[`LAB_REF_${svc.toUpperCase()}`] || null;
  if (svc === "web") {
    const wt = /worktrees?\//.test(env.knobs.WEB_SOURCE ?? "");
    return { ref: wt ? ref : null, sha: null, local: !wt };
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
        title={keys.join(", ")}
        className="cursor-pointer rounded-full bg-secondary px-2 py-px text-[11px] text-dim ring-1 ring-inset ring-line-soft transition-colors hover:text-ink">
        환경변수 <span className="num font-medium">{keys.length}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[340px] p-3">
        <div className="mb-2.5 text-[11.5px] text-faint">
          <span className="num text-dim">{svc}</span> 전용 ·
          <span className="num"> application.yml</span> 보다 <b className="text-dim">우선</b>
        </div>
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
  env, working, pick, jobLabel, onPick, lines, onAct,
}: {
  env: Env; working: boolean;
  pick: string;                       // "" = 전체
  jobLabel: string | null;            // 작업 출력을 보고 있으면 그 이름
  onPick: (service: string) => void;
  lines: Line[];
  onAct: (a: string) => void;
}) {
  const st = working ? "busy" : envState(env);
  const used = env.services.reduce((a, s) => a + (memPair(s.mem)?.used ?? 0), 0);
  const limit = env.services.reduce((a, s) => a + (memPair(s.mem)?.limit ?? 0), 0);
  const up = envUptime(env);
  const bad = env.services.filter(failed);
  const pct = limit ? Math.min(100, (used * 100) / limit) : 0;

  return (
    <div className="grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)]">

      {/* ── 머리: 이름 · 상태 · 주소 · 할 수 있는 일 ── */}
      <header className="flex h-14 items-center gap-3 border-b border-line px-5">
        <span className="size-2.5 rounded-full" style={{ background: slotColor(env.slot) }} />
        <h1 className="num text-[19px] font-semibold tracking-[.01em] text-ink">{env.name}</h1>
        <Badge variant={st === "fail" ? "destructive" : st === "run" ? "success" : "secondary"}>
          {working ? "작업 중" : LABEL[st]}
        </Badge>
        <span className="num text-[12.5px] text-faint">
          {env.running}/{env.total}{up && ` · ${fmtUptime(up)}째`}
        </span>
        {env.host && (
          <a href={`https://${env.host}`} target="_blank" rel="noreferrer"
            className="num inline-flex items-center gap-1.5 text-[13px] text-[color:var(--lab-accent)] hover:underline">
            {env.host}<ExternalLink className="size-3.5" />
          </a>
        )}

        <span className="flex-1" />
        <Button size="sm" variant="outline" onClick={() => onAct("doctor")} loading={working}>
          <Stethoscope /> 진단
        </Button>
        <Button size="sm" variant="outline" onClick={() => onAct("safety")}>
          <ShieldCheck /> 안전 검사
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="더 많은 작업"
            className={buttonVariants({ variant: "outline", size: "icon-sm" })}>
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

      {/* ── 띠: 무엇으로 조립했나 · 얼마나 쓰나. **한 줄입니다** — 카드로 만들면 로그를 밀어냅니다. ── */}
      <div className="flex flex-wrap items-center gap-x-7 gap-y-2 border-b border-line bg-panel px-5 py-2.5">
        {(["server", "ai", "web"] as const).map((svc) => {
          const c = combo(env, svc);
          const kv = env.custom?.[svc];
          return (
            <span key={svc} className="flex items-baseline gap-2">
              <span className="tag">{svc}</span>
              <span className="num text-[12.5px]">
                {c.local ? <span className="text-warn" title="박스에 받아 둔 소스를 그대로 빌드 · git 브랜치·SHA 로 고정 안 함">로컬</span> : (<>
                  <span className="text-ink">{c.ref ?? "ECR"}</span>
                  {c.sha && <span className="ml-1.5 text-faint">{c.sha}</span>}
                </>)}
              </span>
              {kv && Object.keys(kv).length > 0 && <Custom svc={svc} kv={kv} />}
            </span>
          );
        })}

        {/* 🔴 **돈이 나가는 칸입니다.** 기본이 진짜 업체 호출이라, 어느 것이 대역인지
            안 보이면 가짜인 줄 알고 OpenRouter 를 부릅니다 (2026-09-17 실측). */}
        <span className="flex items-baseline gap-2"
          title={Object.entries(FAKE)
            .map(([k, l]) => `${l} — ${fakeList(env).includes(k) ? "가짜" : "진짜 · 과금됨"}`)
            .join("\n")}>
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
          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-sunk ring-1 ring-inset ring-line-soft">
            <span className="block h-full transition-[width] duration-500"
              style={{ width: `${pct}%`,
                background: pct > 85 ? "var(--lab-bad)" : pct > 70 ? "var(--lab-warn)" : slotColor(env.slot) }} />
          </span>
          <span className="num text-[12.5px] text-dim">
            <b className="font-semibold text-ink">{fmtSize(used)}</b>
            {limit ? <> / {fmtSize(limit)}</> : <span className="text-faint"> · 한도 못 읽음</span>}
          </span>
        </span>
      </div>

      {/* ── 본문: 왼쪽에서 고르고 오른쪽에서 읽습니다 ── */}
      <div className="grid min-h-0 grid-cols-[288px_minmax(0,1fr)]">
        <aside className="thin-scroll flex min-h-0 flex-col overflow-y-auto border-r border-line bg-panel">
          {bad.length > 0 && (
            <div className="m-3 rounded-block border border-[color:var(--lab-bad)]/35 bg-destructive/10 px-3 py-2.5">
              <div className="num text-[12.5px] text-[color:var(--el-error-strong)]">
                {bad.map((s) => s.name).join(" · ")} 멈춤
              </div>
              <button onClick={() => onPick(bad[0].name)}
                className="mt-1 cursor-pointer text-[12px] text-dim underline underline-offset-2 hover:text-ink">
                로그 보기
              </button>
            </div>
          )}

          <button onClick={() => onPick("")}
            className={cn("relative flex h-11 shrink-0 items-center gap-2.5 border-b border-line-soft px-4 text-left text-[13.5px] transition-colors",
              pick === "" ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/55")}>
            {pick === "" && <span className="absolute top-0 bottom-0 left-0 w-[3px]" style={{ background: "var(--lab-accent)" }} />}
            <span className="tag">전체</span>
            <span className="text-[13px]">환경 전체</span>
          </button>

          {env.services.map((s) => {
            const w = word(s);
            const m = memPair(s.mem);
            const on = pick === s.name;
            return (
              <button key={s.name} onClick={() => onPick(s.name)}
                className={cn("relative grid shrink-0 grid-cols-[10px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 border-b border-line-soft px-4 py-2.5 text-left transition-colors",
                  on ? "bg-secondary" : "hover:bg-secondary/45")}>
                {/* 고른 줄만 강조색 막대. 색 규칙 그대로 -- 강조색은 「고른 것」 전용입니다. */}
                {on && <span className="absolute top-0 bottom-0 left-0 w-[2px]"
                  style={{ background: "var(--lab-accent)" }} />}
                <Dot tone={w.tone} pulse={w.tone === "warn"} />
                {/* 🔴 **이름이 곧 색입니다.** 로그의 `fake-soniox-1 |` 앞머리와 같은 색이라
                    한 번 익히면 로그만 보고 누구 말인지 압니다. 점(상태)과는 자리가
                    달라서 안 섞입니다 -- 색은 「무엇인지」, 점은 「어떤지」입니다. */}
                <span className="num truncate text-[14px] font-medium"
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

        <LogPane
          title={jobLabel ?? (pick ? `${env.name} · ${pick}` : `${env.name} · 전체`)}
          lines={lines}
          // 작업 출력은 **실시간이 아닙니다** — 끝난 결과입니다. 배지를 달면 거짓말입니다.
          live={!jobLabel && !working && st !== "idle"} />
      </div>
    </div>
  );
}
