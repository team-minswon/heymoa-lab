import * as React from "react";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { when } from "@/lib/time";

/** `MM-DD HH:mm`(KST). 글자는 평범하게 두고 안 갈라지게 하는 것은 CSS 입니다 — 복사·찾기가 맞습니다. */
export const When = ({ iso }: { iso: string }) => <span className="whitespace-nowrap">{when(iso)}</span>;

/** 눌러서 글자를 복사하는 버튼. 식별자·명령 한 줄을 에이전트에게 넘길 때 씁니다. */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <button type="button" aria-label={label} data-tip={text}
      onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }, () => {}); }}
      className={cn("num shrink-0 cursor-copy whitespace-nowrap rounded-[4px] border border-line px-1.5 py-0.5 text-[11.5px] text-dim hover:text-ink", className)}>
      {done ? "복사됨" : label}
    </button>
  );
}

/**
 * 짧은 표기 = 종류 접두 + 6~8자. 전체는 hover(title), 누르면 전체를 복사합니다.
 *   실행 20260923T124813Z → 그대로 (주소·폴더·S3·보고서 제목이 다 이 이름입니다)
 *   dep_/data_/q_/act_<ULID> → 접두 + 뒤 6자 (ULID 앞 10자는 시각이라 하루 안에서 거의 같습니다)
 */
export function idShort(id: string | null | undefined): string {
  if (!id) return "—";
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
      <button type="button" data-tip={id} onClick={copy} aria-label={`${id} 복사`}
        className="cursor-copy rounded-[3px] hover:text-ink focus-visible:outline-1 focus-visible:outline-[color:var(--lab-accent)]">
        {copied ? "복사됨" : idShort(id)}
      </button>
      {onOpen && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(); }} aria-label={`${id} 열기`}
          className="cursor-pointer self-center text-dim hover:text-ink"><ArrowUpRight className="size-3" /></button>
      )}
    </span>
  );
}
