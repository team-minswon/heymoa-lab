import * as React from "react";
import { CircleCheck, Hammer, CircleAlert } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { getRefs, type Branch, type Refs } from "@/lib/api";
import { cn } from "@/lib/utils";

export type Pick = { server: string; ai: string; web: string };
const SVCS = ["server", "ai", "web"] as const;
const NOTE: Record<string, string> = {
  server: "코틀린. 구우면 2코어에서 5~8분입니다",
  ai: "파이썬. 구워도 1~2분입니다",
  web: "언제나 소스를 그대로 씁니다 — 이미지가 없습니다",
};

/**
 * 🔴 **이 화면의 진짜 일입니다** — 저장소 셋의 버전을 골라 **한 벌로 조립**합니다.
 *  ECR 에 이미지가 있으면 빌드를 건너뛰어 1~2분, 없으면 구워야 합니다.
 *  그 차이를 여기서 말해 주지 않으면 **사람이 매번 기다려 보고 나서** 압니다 —
 *  그래서 고를 때마다 아래 한 줄이 「지금 고른 것이면 몇 분」을 다시 셉니다.
 */
export function NewEnv({ pick }: { pick: Pick }) {
  const [refs, setRefs] = React.useState<Refs | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [sel, setSel] = React.useState<Pick>({ ...pick });

  React.useEffect(() => { getRefs().then(setRefs).catch((e) => setErr(String(e))); }, []);
  const choose = (svc: keyof Pick, v: string) => {
    pick[svc] = v;                      // 부모가 들고 갈 그릇에 바로 씁니다
    setSel((p) => ({ ...p, [svc]: v }));
  };

  if (err) return <p className="text-[13.5px] text-bad">브랜치 목록을 못 받았습니다 — {err}</p>;
  if (!refs) return <p className="text-[13.5px] text-dim">브랜치를 읽는 중…</p>;

  const find = (svc: string, name: string): Branch | undefined =>
    refs[svc]?.branches.find((b) => b.name === name);
  // 구워야 하는 것: local 이거나, ECR 에 없다고 **확인된** 것.
  // 🔴 `null`(못 물어봄)은 「없다」가 아닙니다 — 따로 셉니다.
  const bake = SVCS.filter((s) => s !== "web").filter((s) =>
    sel[s] === "local" || find(s, sel[s])?.ecr === false);
  const unknown = SVCS.filter((s) => s !== "web").filter((s) =>
    sel[s] !== "local" && find(s, sel[s])?.ecr == null);
  const mins = bake.includes("server") ? "8~12분" : bake.length ? "3~5분" : "1~2분";

  return (
    <div className="flex flex-col gap-4">
      {SVCS.map((svc) => {
        const list = refs[svc]?.branches ?? [];
        const cur = find(svc, sel[svc]);
        return (
          <div key={svc} className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-3">
            <span className="tag">{svc}</span>
            <div className="flex min-w-0 flex-col gap-1">
              <Select value={sel[svc]} onValueChange={(v) => choose(svc, String(v))}>
                <SelectTrigger className="h-9 w-full font-mono"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="local">local — 호스트의 작업 트리를 굽습니다</SelectItem>
                  {list.map((b) => (
                    <SelectItem key={b.name} value={b.name}>
                      <span className="font-mono">{b.name}</span>
                      <span className="ml-2 text-[12.5px] text-muted-foreground">
                        {b.ecr === true ? "ECR 있음" : b.ecr === false ? "구워야 함" : "확인 못 함"}
                        {b.when ? ` · ${b.when}` : ""}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="flex items-center gap-1.5 text-[12px] text-faint">
                {svc !== "web" && sel[svc] !== "local" && (
                  cur?.ecr === true ? <><CircleCheck className="size-3 text-ok" />이미지가 있어 바로 뜹니다</>
                  : cur?.ecr === false ? <><Hammer className="size-3 text-warn" />구워야 합니다</>
                  : <><CircleAlert className="size-3 text-warn" />ECR 을 못 물어봤습니다</>
                )}
                {(svc === "web" || sel[svc] === "local") && NOTE[svc]}
              </span>
            </div>
          </div>
        );
      })}

      <Separator className="bg-line-soft" />

      <div className={cn("rounded-block border px-3 py-2.5 text-[13px] leading-relaxed",
        bake.length ? "border-[color:var(--lab-warn)]/30 bg-[color:var(--lab-warn)]/8"
                    : "border-[color:var(--lab-ok)]/30 bg-[color:var(--lab-ok)]/8")}>
        <b className={cn("font-semibold", bake.length ? "text-warn" : "text-ok")}>
          뜨기까지 대략 {mins}
        </b>
        <span className="text-dim">
          {bake.length
            ? ` — ${bake.join(" · ")} 를 굽습니다.`
            : " — 전부 ECR 에 있어 빌드를 건너뜁니다."}
          {unknown.length > 0 && ` ECR 을 못 물어본 것: ${unknown.join(" · ")}.`}
        </span>
        <div className="mt-1 text-[12.5px] text-faint">
          바깥은 전부 가짜로 돌고 밖으로 나가는 것은 S3 뿐입니다.
        </div>
      </div>
    </div>
  );
}
