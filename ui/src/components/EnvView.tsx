import * as React from "react";
import { ExternalLink, ScrollText, Stethoscope, MoreHorizontal } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dot, Meter, Spark, fmtSize } from "@/components/Meter";
import { slotColor } from "@/lib/box";
import type { Env, Svc } from "@/lib/lab";
import { LABEL, done, envState, envUptime, failed, fmtUptime, memPair, parked } from "@/lib/lab";
import { cn } from "@/lib/utils";

const TONE = { run: "ok", busy: "warn", fail: "bad", idle: "idle" } as const;

/** `exited (0)` 를 그대로 내면 처음 보는 사람은 정상인지 사고인지 모릅니다 —
 *  마이그레이션은 **끝나면** exited 입니다. 한국어로 말합니다. */
function word(s: Svc): { t: string; tone: "ok" | "warn" | "bad" | "idle" } {
  if (done(s)) return { t: "끝났음", tone: "ok" };
  if (parked(s)) return { t: "안 띄움", tone: "idle" };
  if (failed(s)) return { t: s.health === "unhealthy" ? "고장" : `죽음 ${s.exitCode ?? ""}`.trim(), tone: "bad" };
  if (s.health === "starting" || s.state === "created") return { t: "뜨는 중", tone: "warn" };
  if (s.state === "running") return { t: s.health === "healthy" ? "정상" : "돌고 있음", tone: "ok" };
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

export function EnvView({
  env, working, history, onAct, onLogs,
}: {
  env: Env; working: boolean; history: number[];
  onAct: (a: string) => void; onLogs: (service?: string) => void;
}) {
  const st = working ? "busy" : envState(env);
  const used = env.services.reduce((a, s) => a + (memPair(s.mem)?.used ?? 0), 0);
  const limit = env.services.reduce((a, s) => a + (memPair(s.mem)?.limit ?? 0), 0);
  const up = envUptime(env);
  const bad = env.services.filter(failed);
  // 한 번 돌고 끝난 것은 표 아래로 접어 둡니다 — 늘 초록이라 **볼 일이 없습니다.**
  const live = env.services.filter((s) => !done(s));
  const finished = env.services.filter(done);

  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-5 px-6 py-6">

      {/* ── 한 줄로 지금 상태 ── */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Dot tone={TONE[st]} pulse={st === "busy"} />
        <h1 className="num text-[18px] font-semibold tracking-[.01em] text-ink">{env.name}</h1>
        <Badge variant={st === "fail" ? "destructive" : st === "run" ? "success" : "secondary"}>
          {working ? "작업 중" : LABEL[st]}
        </Badge>
        <span className="num text-[11.5px] text-faint">
          {env.running}/{env.total}{up && ` · ${fmtUptime(up)}째`}
        </span>
        <span className="flex-1" />
        <Button size="sm" variant="outline" onClick={() => onLogs()} disabled={st === "idle"}>
          <ScrollText /> 로그
        </Button>
        <Button size="sm" variant="outline" onClick={() => onAct("doctor")} loading={working}>
          <Stethoscope /> 진단
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="더 많은 작업"
            className={buttonVariants({ variant: "outline", size: "icon-sm" })}>
            <MoreHorizontal className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => onAct("safety")}>안전 검사</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAct("restart")}>다시 시작</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAct("ports")}>포트 보기</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => onAct("down")}>
              내리기 (데이터도 같이)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {env.host && (
        <a href={`https://${env.host}`} target="_blank" rel="noreferrer"
          className="num -mt-2 inline-flex w-fit items-center gap-1.5 text-[12px]
                     text-[color:var(--lab-accent)] hover:underline">
          https://{env.host}<ExternalLink className="size-3" />
        </a>
      )}

      {/* 고장은 **맨 위에서** 말합니다. 표에서 찾게 두면 못 찾습니다. */}
      {bad.length > 0 && (
        <div className="rounded-block border border-[color:var(--lab-bad)]/35 bg-destructive/10 px-3.5 py-2.5">
          <div className="num text-[12px] text-[color:var(--el-error-strong)]">
            {bad.map((s) => s.name).join(", ")} 이(가) 멈췄습니다
          </div>
          <button onClick={() => onLogs(bad[0].name)}
            className="mt-1 cursor-pointer text-[11px] text-dim underline underline-offset-2 hover:text-ink">
            {bad[0].name} 로그 보기
          </button>
        </div>
      )}

      {/* ── 조합 · 사용량 ── */}
      <section className="grid gap-x-8 gap-y-5 rounded-panel border border-line bg-panel p-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2.5">
          <span className="tag">무엇으로 조립했나</span>
          {(["server", "ai", "web"] as const).map((svc) => {
            const c = combo(env, svc);
            return (
              <div key={svc} className="grid grid-cols-[48px_minmax(0,1fr)] items-baseline gap-2">
                <span className="tag">{svc}</span>
                <span className="num truncate text-[12px]">
                  {c.local ? <span className="text-warn">작업 트리</span> : (<>
                    <span className="text-ink">{c.ref ?? "ECR 이미지"}</span>
                    {c.sha && <span className="ml-1.5 text-faint">{c.sha}</span>}
                  </>)}
                </span>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-2">
          <Meter label="이 한 벌이 쓰는 램" total={limit || used || 1}
            segs={[{ label: env.name, value: used, color: slotColor(env.slot) }]}
            tone={limit && used / limit > 0.85 ? "bad" : limit && used / limit > 0.7 ? "warn" : "dim"}
            right={limit ? undefined : <span className="text-faint">{fmtSize(used)} · 한도를 못 읽었습니다</span>}
            note={limit && used / limit > 0.85 ? "한도에 붙었습니다 — 스왑으로 흘러 느려집니다" : null} />
          <Spark data={history} max={Math.max(limit || 1, ...history)} />
          <div className="tag">{history.length < 2 ? "흐름을 모으는 중" : "최근 4분"}</div>
        </div>
      </section>

      {/* ── 컨테이너: 한 줄에 하나. 눌러서 그것만 로그를 봅니다. ── */}
      <section className="overflow-hidden rounded-panel border border-line bg-panel">
        <div className="tag px-4 pt-3 pb-2">컨테이너 {live.length}</div>
        <Separator className="bg-line-soft" />
        <div className="divide-y divide-line-soft">
          {live.map((s) => {
            const w = word(s);
            const m = memPair(s.mem);
            return (
              <button key={s.name} onClick={() => onLogs(s.name)}
                className="grid w-full cursor-pointer grid-cols-[10px_minmax(0,1fr)_52px_88px_56px]
                           items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-secondary/40">
                <Dot tone={w.tone} pulse={w.tone === "warn"} />
                <span className="num truncate text-[12px] text-body">{s.name}</span>
                <span className={cn("num text-[10.5px]",
                  w.tone === "bad" ? "text-bad" : w.tone === "warn" ? "text-warn" : "text-faint")}>{w.t}</span>
                {/* 🔴 한도를 못 읽으면 막대를 안 그립니다 — 0% 는 「여유롭다」는 거짓말입니다. */}
                {m ? (
                  <span className="h-[3px] overflow-hidden rounded-full bg-sunk">
                    <span className="block h-full transition-[width] duration-500"
                      style={{ width: `${Math.min(100, m.pct)}%`,
                        background: m.pct > 85 ? "var(--lab-bad)" : m.pct > 65 ? "var(--lab-warn)" : "var(--lab-idle)" }} />
                  </span>
                ) : <span />}
                <span className="num text-right text-[10.5px] text-faint">{m ? fmtSize(m.used) : ""}</span>
              </button>
            );
          })}
        </div>
        {finished.length > 0 && (
          <div className="border-t border-line-soft px-4 py-2 text-[11px] text-faint">
            <span className="num">{finished.map((s) => s.name).join(" · ")}</span> 는 한 번 돌고 끝났습니다 (정상)
          </div>
        )}
      </section>
    </div>
  );
}
