import * as React from "react";
import { Pause, Play, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { identColor } from "@/lib/palette";
import { cn } from "@/lib/utils";

/** 도커 컴포즈 로그는 `server-1  | 본문` 꼴입니다. 앞머리를 갈라 두면 **색을 칠할 수 있습니다.** */
export type Line = { text: string; who?: string; kind?: "err" | "warn" | "meta" };

export function splitLine(raw: string): { who?: string; text: string } {
  const m = /^([A-Za-z0-9][\w.-]*)\s*\|\s?(.*)$/.exec(raw);
  return m ? { who: m[1], text: m[2] } : { text: raw };
}

/**
 * 🔴 **로그는 서랍이 아니라 본문입니다.** 아래에서 올라오는 서랍은 화면의 절반을 덮고,
 *  덮은 동안 무엇이 도는지가 안 보입니다. 랩에서 하는 일의 대부분이 로그를 보는 것이라
 *  오른쪽 전체를 내줍니다 — 고르는 것은 왼쪽, 읽는 것은 오른쪽입니다.
 */
export function LogPane({ title, lines, live, note = "마지막 300줄부터" }: { title: string; lines: Line[]; live: boolean; note?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const stick = React.useRef(true);
  const [follow, setFollow] = React.useState(true);
  const [q, setQ] = React.useState("");

  // 위로 올려 읽는 중이면 따라가지 않습니다. **붙기 전에** 의도를 읽습니다.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current && follow) el.scrollTop = el.scrollHeight;
  }, [lines, follow]);

  const shown = q ? lines.filter((l) => (l.who ?? "").concat(l.text).toLowerCase().includes(q.toLowerCase())) : lines;
  // 앞머리 폭을 **제일 긴 이름에 맞춰 한 번만** 정합니다 — 줄마다 다르면 본문이 톱니가 됩니다.
  const pad = Math.min(18, Math.max(0, ...lines.slice(-400).map((l) => (l.who ?? "").length)));

  return (
    <section className="flex min-h-0 min-w-0 flex-col bg-sunk">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3.5">
        <span className="num truncate text-[13px] font-semibold text-body">{title}</span>
        {live && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-chip bg-[color:var(--lab-ok)]/12 px-2 py-0.5">
            <span className="size-1.5 animate-pulse rounded-full bg-[color:var(--lab-ok)]" />
            <span className="whitespace-nowrap text-[11px] font-medium text-ok">실시간</span>
          </span>
        )}
        <span className="flex-1" />

        <label className="flex h-8 shrink-0 items-center gap-1.5 rounded-control border border-input
                          bg-transparent px-2.5 focus-within:border-[color:var(--lab-accent)]">
          <Search className="size-3.5 shrink-0 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="찾기"
            className="w-28 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-faint" />
          {q && <button onClick={() => setQ("")} className="cursor-pointer text-faint hover:text-ink">
            <X className="size-3.5" /></button>}
        </label>

        <Button size="sm" variant="outline" onClick={() => { setFollow((f) => !f); stick.current = true; }}>
          {follow ? <><Pause /> 멈춤</> : <><Play /> 따라가기</>}
        </Button>
      </header>

      <div ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="thin-scroll min-h-0 flex-1 overflow-auto px-3.5 py-3">
        {shown.length === 0 ? (
          <p className="text-[13px] text-faint">
            {q ? `「${q}」 에 걸리는 줄 없음` : "받은 줄 없음 · 기다리는 중"}
          </p>
        ) : (
          <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[12.5px] leading-[1.75] text-body">
            {shown.map((l, i) => (
              <span key={i} className="block">
                {/* 🔴 **어느 컨테이너가 말했는지가 제일 먼저 필요한 정보입니다.**
                    열한 개가 한 칸에 섞여 흐르면 본문만 봐서는 누구 말인지 못 가립니다.
                    이름은 `lib/palette.ts` 가 **해시로 고정**한 색이라 목록에서 본 색과 같습니다. */}
                {l.who && (
                  <span style={{ color: identColor(l.who) }}>
                    {l.who.padEnd(pad)}{"  "}
                  </span>
                )}
                <span className={cn(
                  l.kind === "err" && "text-bad",
                  l.kind === "warn" && "text-warn",
                  l.kind === "meta" && "text-faint")}>{l.text}</span>
              </span>
            ))}
          </pre>
        )}
      </div>

      <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-line px-3.5">
        <span className="num text-[11px] text-faint">
          {q ? `${shown.length} / ${lines.length} 줄` : `${lines.length} 줄`}
        </span>
        {!follow && <span className="text-[11px] text-warn">멈춤 · 새 줄은 계속 쌓입니다</span>}
        <span className="flex-1" />
        <span className="text-[11px] text-faint">{note}</span>
      </footer>
    </section>
  );
}
