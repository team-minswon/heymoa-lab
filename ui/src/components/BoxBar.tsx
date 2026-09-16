import * as React from "react";
import { Meter, fmtSize } from "@/components/Meter";
import { Separator } from "@/components/ui/separator";
import { OTHER_COLOR, slotColor, type Host } from "@/lib/box";
import { ENV_MiB, fmtUptime } from "@/lib/lab";

/**
 * 🔴 **환경 카드만 있으면 「한 벌 더 띄워도 되나」를 아무도 모릅니다.**
 *  이 랩은 EC2 **한 대**이고, 환경은 그 한 대의 램을 나눠 씁니다 — 그 나눔이
 *  안 보이면 「＋ 새 환경」은 눌러 보고 나서야 결과를 아는 버튼입니다.
 *  램 막대를 **환경별로 칸을 갈라** 그리는 이유가 그것입니다.
 */
export type EnvMem = { slot: number; name: string; mem: number };

export function BoxBar({ host, envMem }: { host: Host | null; envMem: EnvMem[] }) {
  if (!host) {
    return (
      <section className="rounded-panel border border-line bg-panel px-4 py-3.5">
        <div className="tag">이 박스</div>
        <p className="mt-1.5 text-[12px] text-dim">기계 형편을 못 읽었습니다 — 관제가 다시 뜨는 중일 수 있습니다.</p>
      </section>
    );
  }

  const envTotal = envMem.reduce((a, e) => a + e.mem, 0);
  // 환경이 아닌 것(OS·도커·관제)은 **빼지 않고 따로 칸을 줍니다** — 안 보이면
  // 「환경 둘이 3.2 인데 왜 5.1 이 찼지」가 됩니다.
  const other = Math.max(0, host.mem.used - envTotal);
  const free = Math.max(0, host.mem.total - host.mem.used);
  const roomFor = Math.floor(free / ENV_MiB);

  const swapPct = host.swap.total ? (host.swap.used * 100) / host.swap.total : 0;
  const diskPct = host.disk.total ? (host.disk.used * 100) / host.disk.total : 0;

  return (
    <section className="rounded-panel border border-line bg-panel">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pt-3.5 pb-2.5">
        <h2 className="text-[13px] font-semibold text-ink">이 박스 하나</h2>
        <span className="num text-[11px] text-faint">
          {host.cpus}코어 · 램 {fmtSize(host.mem.total, true)} · {fmtUptime(host.bootedAt)}째 켜짐
        </span>
        <span className="flex-1" />
        <span className="num text-[11px] text-faint">
          부하 {host.load.map((n) => n.toFixed(2)).join(" ")}
          <span className="ml-1.5 text-[10px]">
            {host.load[0] > host.cpus ? "· 코어보다 큽니다" : "· 여유"}
          </span>
        </span>
      </header>

      <Separator className="bg-line-soft" />

      <div className="grid gap-x-8 gap-y-4 px-4 py-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Meter
          label="램 — 환경들이 나눠 쓰는 것"
          total={host.mem.total}
          segs={[
            ...envMem.map((e) => ({ label: e.name, value: e.mem, color: slotColor(e.slot) })),
            { label: "OS·도커·관제", value: other, color: OTHER_COLOR },
          ]}
          tone={free < ENV_MiB * 0.5 ? "bad" : free < ENV_MiB ? "warn" : "dim"}
          note={
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {envMem.map((e) => (
                <span key={e.slot} className="inline-flex items-center gap-1.5">
                  <i className="size-2 rounded-[2px]" style={{ background: slotColor(e.slot) }} />
                  <span className="num">{e.name} {fmtSize(e.mem)}</span>
                </span>
              ))}
              <span className="inline-flex items-center gap-1.5">
                <i className="size-2 rounded-[2px]" style={{ background: OTHER_COLOR }} />
                <span className="num">그 밖 {fmtSize(other)}</span>
              </span>
              <span className={roomFor >= 1 ? "text-ok" : "text-warn"}>
                남은 {fmtSize(free)} → {roomFor >= 1 ? `한 벌 더 들어갑니다` : "한 벌이 안 들어갑니다"}
              </span>
            </span>
          }
        />

        <div className="flex flex-col gap-4">
          <Meter
            label="스왑 — 램이 모자랄 때의 방석"
            total={host.swap.total}
            segs={[{ label: "쓴 것", value: host.swap.used, color: swapPct > 20 ? "var(--lab-warn)" : "#4a5563" }]}
            tone={swapPct > 20 ? "warn" : "dim"}
            note={
              host.swap.total === 0 ? "없습니다 — 램이 차면 컨테이너가 조용히 죽습니다"
                : host.swap.used === 0 ? "아직 한 번도 안 썼습니다"
                : "쓰고 있습니다 — 안 죽은 대신 느려집니다"
            }
          />
          <Meter
            label="디스크"
            total={host.disk.total}
            segs={[{ label: "쓴 것", value: host.disk.used, color: diskPct > 80 ? "var(--lab-warn)" : "#4a5563" }]}
            tone={diskPct > 80 ? "warn" : "dim"}
            note={diskPct > 80 ? "이미지와 볼륨을 걷어야 합니다 (docker system prune)" : "이미지·볼륨·로그가 여기 쌓입니다"}
          />
        </div>
      </div>
    </section>
  );
}
