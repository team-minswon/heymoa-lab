import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type Line = { text: string; kind?: "err" | "warn" | "meta" };

/** 화면 아래에서 올라오는 로그 서랍. 다이얼로그와 같은 고도(e3)입니다. */
export function LogDrawer({
  open, title, tabs, tab, lines, onTab, onClose, action,
}: {
  open: boolean; title: string; tabs: string[]; tab: string; lines: Line[];
  onTab: (t: string) => void; onClose: () => void;
  action?: { label: string; run: () => void } | null;
}) {
  const ref = React.useRef<HTMLPreElement>(null);
  const stick = React.useRef(true);

  // 위로 올려 읽는 중이면 따라가지 않습니다. **붙기 전에** 의도를 읽습니다.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  React.useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-x-3 bottom-3 z-40 mx-auto flex h-[min(58vh,480px)] max-w-[1180px]
                    flex-col overflow-hidden rounded-panel border border-line bg-panel shadow-e3">
      <div className="flex items-center gap-2 border-b border-line-soft px-4 py-2.5">
        <b className="num shrink-0 text-[12px] font-semibold">{title}</b>
        <div className="thin-scroll flex gap-0.5 overflow-x-auto">
          {tabs.map((t) => {
            const v = t === "전체" ? "" : t;
            return (
              <button key={t} onClick={() => onTab(v)}
                className={cn("cursor-pointer whitespace-nowrap rounded-chip px-2 py-1 font-mono text-[11px] transition-colors",
                  v === tab ? "bg-secondary text-ink" : "text-dim hover:bg-secondary/60")}>
                {t}
              </button>
            );
          })}
        </div>
        <span className="flex-1" />
        <Button variant="outline" size="sm" onClick={onClose}><X /> 닫기 (esc)</Button>
      </div>
      <pre ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="thin-scroll m-0 flex-1 overflow-auto whitespace-pre-wrap break-words bg-sunk
                   px-4 py-3 font-mono text-[11.5px] leading-[1.7] text-body">
        {lines.length === 0 && <span className="text-faint">기다리는 중…</span>}
        {lines.map((l, i) => (
          <span key={i} className={cn("block",
            l.kind === "err" && "text-bad", l.kind === "warn" && "text-warn",
            l.kind === "meta" && "text-dim")}>{l.text}</span>
        ))}
        {/* 🔴 `lab` 의 출력은 터미널용이라 「반영하려면 ./lab restart 1」이라고 말하는데,
            **여기엔 그 버튼이 있습니다.** 화면에서 시작한 일을 터미널로 안 넘깁니다. */}
        {action && (
          <Button variant="outline" size="sm" className="mt-2" onClick={action.run}>{action.label}</Button>
        )}
      </pre>
    </div>
  );
}
