import * as React from "react";
import { getRefs, type Refs, type Branch } from "@/lib/api";

export type Pick = { server: string; ai: string; web: string };
const SVCS = ["server", "ai", "web"] as const;
const NOTE: Record<string, string> = {
  server: "코틀린. 구우면 2코어에서 몇 분입니다",
  ai: "파이썬. 굽는 게 빠릅니다",
  web: "언제나 소스를 마운트합니다 — 이미지가 없습니다",
};

/** 🔴 **이 화면의 진짜 일입니다** — 저장소 셋의 버전을 골라 한 벌로 조립합니다.
 *  ECR 에 이미지가 있으면 빌드를 건너뛰어 1~2분, 없으면 구워야 합니다.
 *  **그 차이를 여기서 말해 주지 않으면 사람이 매번 기다려 보고 나서 압니다.** */
export function NewEnv({ pick }: { pick: Pick }) {
  const [refs, setRefs] = React.useState<Refs | null>(null);
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    getRefs().then(setRefs).catch((e) => setErr(String(e)));
  }, []);

  if (err) return <p className="text-[12px] text-bad">브랜치 목록을 못 받았습니다 — {err}</p>;
  if (!refs) return <p className="text-[12px] text-dim">브랜치를 읽는 중…</p>;

  return (
    <div className="flex flex-col gap-3">
      {SVCS.map((svc) => {
        const list: Branch[] = refs[svc]?.branches ?? [];
        const cur = pick[svc];
        return (
          <label key={svc} className="grid grid-cols-[64px_1fr] items-center gap-3">
            <span className="num text-[12px] text-dim">{svc}</span>
            <div className="flex flex-col gap-1">
              <select
                defaultValue={cur}
                onChange={(e) => { pick[svc] = e.target.value; redraw(); }}
                className="w-full rounded border border-line bg-sunk px-2 py-1.5 font-mono text-[12px] text-ink
                           focus:border-accent focus:outline-none"
              >
                <option value="local">local — 작업 트리를 굽습니다</option>
                {list.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                    {b.ecr === true ? "  · ECR 있음" : b.ecr === false ? "  · 구워야 함" : ""}
                    {b.when ? `  (${b.when})` : ""}
                  </option>
                ))}
              </select>
              <span className="text-[10.5px] text-faint">{NOTE[svc]}</span>
            </div>
          </label>
        );
      })}

      <p className="mt-1 border-l-2 border-line pl-2.5 text-[11px] leading-relaxed text-dim">
        고른 셋이 ECR 에 다 있으면 <b className="text-ink">빌드를 건너뜁니다</b> —
        1~2분이면 뜹니다. 하나라도 <span className="text-warn">구워야 함</span>이면 그만큼 더 걸립니다.
        <br />전부 가짜로 돌고 밖으로 나가는 것은 S3 뿐입니다.
      </p>
    </div>
  );
}
