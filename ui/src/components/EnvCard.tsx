import * as React from "react";
import { ExternalLink, ScrollText, Stethoscope, MoreHorizontal, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dot, Meter, Spark, fmtSize } from "@/components/Meter";
import { slotColor } from "@/lib/box";
import type { Env } from "@/lib/lab";
import {
  LABEL, ROLES, done, envState, envUptime, failed, fmtUptime, memPair, parked, type Svc,
} from "@/lib/lab";
import { cn } from "@/lib/utils";

const TONE = { run: "ok", busy: "warn", fail: "bad", idle: "idle" } as const;

/** 컨테이너 한 줄이 **무슨 상태인지 한국어로** 말합니다. `exited (0)` 를 그대로 내면
 *  처음 보는 사람은 그게 정상인지 사고인지 모릅니다 — 마이그레이션은 끝나면 exited 입니다. */
function svcWord(s: Svc): { word: string; tone: "ok" | "warn" | "bad" | "idle" } {
  if (done(s)) return { word: "끝났음", tone: "ok" };
  if (parked(s)) return { word: "안 띄움", tone: "idle" };
  if (failed(s)) return { word: s.health === "unhealthy" ? "고장" : `죽음 ${s.exitCode ?? ""}`.trim(), tone: "bad" };
  if (s.health === "starting" || s.state === "created") return { word: "뜨는 중", tone: "warn" };
  if (s.state === "running") return { word: s.health === "healthy" ? "정상" : "돌고 있음", tone: "ok" };
  return { word: s.state, tone: "idle" };
}

function SvcRow({ s }: { s: Svc }) {
  const { word, tone } = svcWord(s);
  const m = memPair(s.mem);
  return (
    <div className="grid grid-cols-[10px_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 py-[3px]">
      <Dot tone={tone} pulse={tone === "warn"} />
      <span className="num truncate text-[11.5px] text-body">{s.name}</span>
      <span className={cn("num text-[10.5px]",
        tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : "text-faint")}>{word}</span>
      <span />
      {/* 🔴 한도를 못 읽으면 **막대를 안 그립니다** — 0% 로 그리면 「여유롭다」는
          거짓말이 됩니다. 숫자만 냅니다. */}
      {m ? (
        <>
          <div className="h-[3px] overflow-hidden rounded-full bg-sunk">
            <div style={{ width: `${Math.min(100, m.pct)}%`,
              background: m.pct > 85 ? "var(--lab-bad)" : m.pct > 65 ? "var(--lab-warn)" : "var(--lab-idle)" }}
              className="h-full transition-[width] duration-500" />
          </div>
          <span className="num text-[10px] text-faint">{fmtSize(m.used)}</span>
        </>
      ) : (<><span /><span /></>)}
    </div>
  );
}

/** 무엇으로 조립된 한 벌인가. **이것이 안 보이면 「내 브랜치가 뜬 게 맞나」를 못 답합니다.**
 *
 *  🔴 **`.env` 에 적힌 것이 아니라 도는 컨테이너의 이미지를 봅니다.** 적어 둔 것은
 *  의도이고 도는 것은 사실입니다 — `lab up` 이 중간에 실패하면 둘이 갈라집니다.
 *  브랜치 이름만 `.env` 의 `LAB_REF_*` 에서 빌립니다(이미지에는 sha 밖에 없습니다). */
function Combo({ env }: { env: Env }) {
  const img = (n: string) => env.services.find((s) => s.name === n)?.image ?? null;
  const row = (svc: "server" | "ai" | "web") => {
    const ref = env.knobs[`LAB_REF_${svc.toUpperCase()}`] || null;
    if (svc === "web") {
      const src = env.knobs.WEB_SOURCE ?? "";
      const wt = /worktrees?\//.test(src);
      return { ref: wt ? ref : null, sha: null, local: !wt };
    }
    const i = img(svc) ?? "";
    const ecr = i.includes(".dkr.ecr.");
    return { ref, sha: ecr ? (i.split(":").pop() ?? "").slice(0, 8) : null, local: !ecr };
  };
  return (
    <div className="flex flex-col gap-1">
      {(["server", "ai", "web"] as const).map((svc) => {
        const r = row(svc);
        return (
          <div key={svc} className="grid grid-cols-[52px_minmax(0,1fr)] items-baseline gap-2">
            <span className="tag">{svc}</span>
            <span className="num truncate text-[11.5px]">
              {r.local ? <span className="text-warn">작업 트리를 구웠습니다</span> : (
                <>
                  <span className="text-ink">{r.ref ?? "ECR 이미지"}</span>
                  {r.sha && <span className="ml-1.5 text-faint">{r.sha}</span>}
                </>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function EnvCard({
  env, working, history, onAct, onOpen,
}: {
  env: Env; working: boolean; history: number[];
  onAct: (a: string) => void; onOpen: () => void;
}) {
  const st = working ? "busy" : envState(env);
  const used = env.services.reduce((a, s) => a + (memPair(s.mem)?.used ?? 0), 0);
  const limit = env.services.reduce((a, s) => a + (memPair(s.mem)?.limit ?? 0), 0);
  const peak = Math.max(limit || 1, ...history);
  const running = env.services.filter((s) => s.state === "running").length;
  const up = envUptime(env);
  const bad = env.services.filter(failed);

  return (
    <article className="overflow-hidden rounded-panel border border-line bg-panel"
      style={{ boxShadow: `inset 3px 0 0 ${st === "idle" ? "var(--lab-idle)" : slotColor(env.slot)}` }}>

      {/* ── 머리: 누가·어떤 상태로·언제부터 ── */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3.5 pb-3">
        <Dot tone={TONE[st]} pulse={st === "busy"} />
        <h3 className="num text-[14px] font-semibold tracking-[.01em] text-ink">{env.name}</h3>
        <Badge variant={st === "fail" ? "destructive" : st === "run" ? "success" : "secondary"}>
          {working ? "작업 중" : LABEL[st]}
        </Badge>
        <span className="num text-[11px] text-faint">
          {running}/{env.total} 컨테이너{up && ` · ${fmtUptime(up)}째`}
        </span>
        <span className="flex-1" />
        {env.host && (
          <a href={`https://${env.host}`} target="_blank" rel="noreferrer"
            className="num inline-flex items-center gap-1 text-[11.5px] text-[color:var(--lab-accent)] hover:underline">
            {env.host}<ExternalLink className="size-3" />
          </a>
        )}
      </header>

      {/* 고장은 **맨 위에서** 말합니다. 아래 표에서 찾게 두면 못 찾습니다. */}
      {bad.length > 0 && (
        <div className="mx-4 mb-3 rounded-block border border-[color:var(--lab-bad)]/35 bg-destructive/10 px-3 py-2">
          <div className="num text-[11.5px] text-[color:var(--el-error-strong)]">
            {bad.map((s) => s.name).join(", ")} 이(가) 멈췄습니다
          </div>
          <div className="mt-0.5 text-[11px] text-dim">「로그」에서 그 컨테이너를 골라 보세요.</div>
        </div>
      )}

      <Separator className="bg-line-soft" />

      {/* ── 조합 + 사용량 ── */}
      <div className="grid gap-x-8 gap-y-4 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2">
          <span className="tag">무엇으로 조립했나</span>
          <Combo env={env} />
          <p className="text-[11px] leading-snug text-faint">
            도는 컨테이너의 이미지에서 읽은 값입니다 — <b>적어 둔 것이 아니라 뜬 것</b>입니다.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Meter label="이 한 벌이 쓰는 램" total={limit || used || 1}
            segs={[{ label: env.name, value: used, color: slotColor(env.slot) }]}
            tone={limit && used / limit > 0.85 ? "bad" : limit && used / limit > 0.7 ? "warn" : "dim"}
            right={limit ? undefined : <span className="text-faint">{fmtSize(used)} · 한도를 못 읽었습니다</span>}
            note={
              limit ? (used / limit > 0.85
                ? "한도에 붙었습니다 — 스왑으로 흘러 느려집니다"
                : "컨테이너 한도를 다 합친 값이 분모입니다")
                : null
            } />
          <Spark data={history} max={peak} />
          {/* 🔴 빈 네모만 두면 「고장났나」로 읽힙니다 — 왜 비었는지 말합니다. */}
          <div className="tag">{history.length < 2 ? "흐름을 모으는 중 — 4초마다 한 점" : "최근 4분"}</div>
        </div>
      </div>

      <Separator className="bg-line-soft" />

      {/* ── 컨테이너: 역할로 묶습니다. 열한 개를 한 덩어리로 내면 벽입니다. ── */}
      <div className="grid gap-x-7 gap-y-3.5 px-4 py-4 sm:grid-cols-2 lg:grid-cols-3">
        {ROLES.map((role) => {
          const list = env.services.filter((s) =>
            ROLES.find((r) => r.has(s.name))?.id === role.id);
          if (!list.length) return null;
          return (
            <div key={role.id} className="min-w-0">
              <div className="tag mb-1.5">{role.label}</div>
              {list.map((s) => <SvcRow key={s.name} s={s} />)}
            </div>
          );
        })}
      </div>

      {/* ── 할 수 있는 일 ── */}
      <div className="flex flex-wrap items-center gap-2 border-t border-line-soft bg-sunk/60 px-4 py-3">
        <Button size="sm" variant="outline" onClick={() => onAct("logs")} disabled={st === "idle"}>
          <ScrollText /> 로그 보기
        </Button>
        <Button size="sm" variant="outline" onClick={() => onAct("doctor")} loading={working}>
          <Stethoscope /> 진단
        </Button>
        <span className="text-[11px] text-faint">
          진단은 설정이 컨테이너 안에 실제로 들어갔는지를 물어봅니다
        </span>
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="더 많은 작업"
            className={buttonVariants({ variant: "outline", size: "icon-sm" })}>
            <MoreHorizontal className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => onAct("safety")}>안전 검사</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAct("restart")}>다시 시작</DropdownMenuItem>
            <DropdownMenuItem onClick={onOpen}>포트·주소 보기</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => onAct("down")}>
              내리기 (데이터도 같이)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  );
}

/** 🔴 **빈 자리를 안 그리면 자리가 몇 개인지 모릅니다.** 카드 하나만 떠 있으면
 *  「이 박스엔 하나만 되나 보다」로 읽힙니다 — 자리는 있는데요. */
export function EmptySlot({ slot, onNew, room }: { slot: number; onNew: () => void; room: boolean }) {
  return (
    <article className="flex flex-col items-start gap-2 rounded-panel border border-dashed border-line bg-panel/40 px-4 py-6">
      <div className="flex items-center gap-2.5">
        <Dot tone="idle" />
        <h3 className="num text-[14px] font-semibold text-faint">env-00{slot}</h3>
        <Badge variant="outline" className="text-faint">빈 자리</Badge>
      </div>
      <p className="max-w-[52ch] text-[11.5px] leading-relaxed text-dim">
        저장소 셋(server · ai · web)의 브랜치를 골라 한 벌로 조립합니다.
        ECR 에 이미지가 있는 브랜치면 <b className="text-ink">빌드를 건너뛰어 1~2분</b>,
        없으면 구워야 합니다.
      </p>
      <Button size="sm" className="mt-1" onClick={onNew} disabled={!room}>
        <Plus /> 여기에 띄우기
      </Button>
      {!room && <span className="text-[11px] text-warn">램이 한 벌만큼 안 남았습니다</span>}
    </article>
  );
}
