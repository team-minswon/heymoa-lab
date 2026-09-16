import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  counted, ENV_MiB, envState, MEM_TOTAL, memPair, type AuditRow, type Env,
} from "@/lib/lab";

/** 랙 맨 위 이름판과 그 아래 한 줄짜리 계기. 여기서 답하는 것은 **「괜찮나」** 하나입니다. */
export function Head({
  domain, fresh, stale, onNew, onRefresh, slots,
}: {
  domain: string | null; fresh: string; stale: boolean;
  onNew: () => void; onRefresh: () => void; slots: Env[];
}) {
  const all = slots.flatMap(counted);
  const running = all.filter((x) => x.state === "running").length;
  const bad = slots.filter((e) => envState(e) === "fail");
  const probes = slots.flatMap((e) => e.reach ? [e.reach.server, e.reach.ai] : []).filter(Boolean);
  const ok = probes.filter((r) => r!.ok).length;
  const used = slots.reduce((a, e) => a + e.services.reduce((b, s) => b + (memPair(s.mem)?.used ?? 0), 0), 0);
  const free = MEM_TOTAL - used;
  const more = Math.max(0, Math.floor((free - 450) / ENV_MiB));

  const Cell = ({ label, value, sub, tone }: {
    label: string; value: React.ReactNode; sub: string; tone?: string;
  }) => (
    <div className="bg-panel px-3.5 py-2.5">
      <div className="silk">{label}</div>
      <div className={cn("mt-0.5 font-mono text-[19px] font-semibold tabular-nums", tone)}>
        {value}<span className="ml-1 text-[10px] font-normal text-dim">{sub}</span>
      </div>
    </div>
  );

  return (
    <>
      <div className="flex flex-wrap items-end gap-3 border-b border-etch pb-3">
        <div>
          {/* 이름판. 랙 앞판에 새겨진 글자라 자간이 넓습니다. */}
          <div className="font-mono text-[17px] font-semibold tracking-[.06em]">HEYMOA—LAB</div>
          <div className="silk mt-[3px]">{domain ?? "관제 · 로컬"}</div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {/* 화면에 있는 것이 **지금인지 옛날인지**를 사람이 알 길이 이것뿐입니다. */}
          <span className={cn("silk", stale && "text-bad")}>{fresh}</span>
          <Button variant="outline" size="sm" onClick={onRefresh} aria-label="다시 읽기">↻</Button>
          <Button size="sm" onClick={onNew}>＋ 새 환경</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-block border border-etch bg-etch sm:grid-cols-4">
        <Cell label="환경" value={slots.length} sub={`/ ${9}벌${bad.length ? ` · 멈춤 ${bad.length}` : ""}`}
          tone={bad.length ? "text-bad" : undefined} />
        <Cell label="컨테이너" value={running} sub={`/ ${all.length}`}
          tone={running < all.length ? "text-warn" : undefined} />
        <Cell label="밖에서" value={probes.length ? `${ok}/${probes.length}` : "—"}
          sub={probes.length ? "" : "도는 것 없음"}
          tone={probes.length && ok < probes.length ? "text-bad" : undefined} />
        <Cell label="램" value={(free / 1024).toFixed(1)} sub={`GiB 남음 · ${more}벌 더`}
          tone={more ? undefined : "text-warn"} />
      </div>
    </>
  );
}

/** 랙 아래 얇은 띠. 🔴 **이 랩의 고질병은 「조용히 아무 일도 안 함」이었습니다** —
 *  버튼이 요청조차 안 보냈고, 폴링이 굶었고, 연기 검사가 실패했는데 아무도 안 봤습니다.
 *  마지막 네 건을 늘 눈앞에 둡니다. */
export function Recent({ rows, onOpen }: { rows: AuditRow[]; onOpen: () => void }) {
  return (
    <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-etch pt-3">
      <span className="silk">최근</span>
      {rows.slice(0, 4).map((r, i) => (
        <span key={i} className="font-mono text-[11px] text-dim">
          {r.at.slice(11, 16)}{" "}
          <span className="text-ink">{r.action} {(r.args ?? []).join(" ")}</span>{" "}
          <span className={r.exit === 0 ? "text-ok" : "text-bad"}>
            {r.exit === 0 ? "성공" : `실패 ${r.exit}`}
          </span>
        </span>
      ))}
      {!rows.length && <span className="font-mono text-[11px] text-dim">아직 없습니다</span>}
      <button onClick={onOpen} className="silk ml-auto cursor-pointer hover:text-ink">전부 보기 →</button>
    </div>
  );
}

/** 빈 랙 칸.
 *
 *  🔴 **아래가 그냥 비어 있으면 「끝났나?」로 읽힙니다.** 랙이라면 빈 자리는
 *  자리대로 보여야 하고, 무엇보다 **몇 벌이 더 들어가는지**가 여기서 답해집니다 —
 *  예전엔 그 수가 요약 칸의 작은 글자 하나였습니다.
 *  자리 수는 램이 정합니다. 슬롯이 남아도 램이 없으면 못 세웁니다. */
export function EmptySlots({ fits, blocked, onNew }: {
  fits: number; blocked: number; onNew: () => void;
}) {
  if (fits <= 0 && blocked <= 0) return null;
  const Ear = ({ dim }: { dim?: boolean }) => (
    <div className={cn("flex flex-col items-center justify-between py-[9px]", dim ? "opacity-20" : "opacity-40")}>
      <span className="screw" aria-hidden /><span className="screw" aria-hidden />
    </div>
  );
  return (
    <div className="flex flex-col gap-2">
      {[...Array(fits)].map((_, i) => (
        <button key={`f${i}`} onClick={onNew}
          className="group grid cursor-pointer grid-cols-[24px_minmax(0,1fr)_24px] rounded-panel
            border border-dashed border-etch text-left transition-colors hover:border-warn">
          <Ear />
          <div className="flex items-center gap-2.5 px-4 py-3">
            <span className="silk group-hover:text-warn">빈 자리</span>
            {i === 0 && <span className="text-[11px] text-dim group-hover:text-label">
              여기에 한 벌 더 세울 수 있습니다</span>}
          </div>
          <Ear />
        </button>
      ))}
      {/* 🔴 **자리가 남은 것과 세울 수 있는 것은 다릅니다.** 슬롯은 아홉인데 램이
          먼저 떨어집니다 — 예전 화면은 「3/9벌」만 말하고 왜 더 못 세우는지는
          작은 글자 하나로 흘렸습니다. 여기서는 자리로 구분해 보입니다. */}
      {[...Array(Math.min(blocked, 6))].map((_, i) => (
        <div key={`b${i}`} aria-disabled
          className="grid grid-cols-[24px_minmax(0,1fr)_24px] rounded-panel border border-etch2">
          <Ear dim />
          <div className="flex items-center gap-2.5 px-4 py-[9px]">
            <span className="silk text-off">자리는 있음</span>
            {i === 0 && <span className="text-[11px] text-off">램이 모자라 못 세웁니다</span>}
          </div>
          <Ear dim />
        </div>
      ))}
      {blocked > 6 && <div className="silk pl-7 text-off">그 밖에 {blocked - 6}자리</div>}
    </div>
  );
}
