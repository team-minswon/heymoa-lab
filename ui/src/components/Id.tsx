import * as React from "react";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 짧은 표기 = 종류 접두 + 6~8자. 전체는 hover(title), 누르면 전체를 복사합니다.
 *   실행 20260923T124813Z → run_09231248 (월일시분 — 폴더 이름이 시각이라 접두만 붙입니다)
 *   dep_/data_/q_/act_<ULID> → 접두 + 뒤 6자 (ULID 앞 10자는 시각이라 하루 안에서 거의 같습니다)
 */
export function idShort(id: string | null | undefined): string {
  if (!id) return "—";
  const run = /^\d{4}(\d{4})T(\d{4})\d{2}Z$/.exec(id);
  if (run) return `run_${run[1]}${run[2]}`;
  const u = /^([a-z]+)_([0-9A-Z]{26})$/.exec(id);
  if (u) return `${u[1]}_${u[2].slice(-6)}`;
  return id;
}

export function Id({ id, className, onOpen }: { id: string | null | undefined; className?: string; onOpen?: () => void }) {
  const [copied, setCopied] = React.useState(false);
  if (!id) return <span className={cn("num text-faint", className)}>—</span>;
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(id).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }, () => {});
  };
  return (
    <span className={cn("num inline-flex items-baseline gap-1 whitespace-nowrap", className)}>
      <button type="button" title={id} onClick={copy} aria-label={`${id} 복사`}
        className="cursor-copy rounded-[3px] hover:text-ink focus-visible:outline-1 focus-visible:outline-[color:var(--lab-accent)]">
        {copied ? "복사됨" : idShort(id)}
      </button>
      {onOpen && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(); }} aria-label={`${id} 열기`}
          className="cursor-pointer self-center text-[color:var(--lab-accent)]"><ArrowUpRight className="size-3" /></button>
      )}
    </span>
  );
}
