import * as React from "react";
import { X } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useGetRefsSuspense } from "@/api/gen";
import type { Branch } from "@/lib/api";
import { fmtSize } from "@/components/Meter";
import { ENV_MiB } from "@/lib/lab";
import { cn } from "@/lib/utils";
import type { Host } from "@/lib/box";

const SVCS = ["server", "ai", "web"] as const;
export type Svc = (typeof SVCS)[number];

/** 밖으로 나가는 셋. **기본은 진짜**이고, 가짜는 실패·지연을 만들어 볼 때 고릅니다. */
const VENDORS = [
  { id: "pyannote", 일: "화자 분리", 업체: "pyannote", 값: "회의 시간만큼 과금" },
  { id: "soniox", 일: "실시간 전사", 업체: "Soniox", 값: "시간당 $0.12" },
  { id: "llm", 일: "모델 호출", 업체: "OpenRouter", 값: "토큰만큼 과금" },
] as const;

export type Plan = {
  refs: Record<Svc, string>;
  fake: string[];
  env: Record<Svc, Record<string, string>>;
};

/**
 * 🔵 **기본은 셋 다 진짜입니다** (2026-09-17 에 뒤집었습니다). 랩은 「운영에 가까운 한 벌」이
 *  목적이고, 가짜는 실패를 만들어 볼 때 고르는 쪽입니다.
 */
export const emptyPlan = (): Plan => ({
  refs: { server: "dev", ai: "dev", web: "dev" },
  fake: [],
  env: { server: {}, ai: {}, web: {} },
});

const NOTE: Record<string, string> = { server: "빌드 5~8분", ai: "빌드 1~2분", web: "소스 빌드" };

/** `components/ui` 에 input 이 없습니다 — 하나 때문에 primitive 를 늘리지 않습니다. */
const FIELD = "h-8 rounded-control border border-input bg-sunk px-2.5 font-mono text-[12.5px] " +
  "text-ink placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-[color:var(--ring)]";

function Section({ 제목, children }: { 제목: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="text-[13px] font-semibold text-ink">{제목}</h2>
      {children}
    </section>
  );
}

/** 두 칸짜리 고르개. 진짜가 기본이라 진짜 쪽이 평범하고 가짜 쪽이 색을 씁니다. */
function Pair({ fake, onReal, onFake }: { fake: boolean; onReal: () => void; onFake: () => void }) {
  const base = "px-3 py-1 text-[12.5px] transition-colors";
  return (
    <span className="inline-flex shrink-0 overflow-hidden rounded-control border border-line">
      <button type="button" onClick={onReal}
        className={cn(base, !fake ? "bg-raise text-ink" : "bg-sunk text-faint hover:text-dim")}>진짜</button>
      <button type="button" onClick={onFake}
        className={cn(base, "border-l border-line",
          fake ? "bg-raise text-ink" : "bg-sunk text-faint hover:text-dim")}>
        가짜
      </button>
    </span>
  );
}

function Row({ 이름, 값 }: { 이름: string; 값: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-[12px] text-faint">{이름}</span>
      <span className="min-w-0 text-right text-[12.5px]">{값}</span>
    </div>
  );
}

/**
 * 🔴 **이 화면의 진짜 일입니다** — 저장소 셋의 버전을 골라 **한 벌로 조립**합니다.
 *
 * 🔵 **요약과 버튼을 한 덩어리로 붙였습니다.** 전에는 「뜨기까지 몇 분」이 화면 아래에
 *  있고 버튼은 그보다 더 아래 부모에 있어서, 무엇을 만드는지 보면서 누를 수가 없었습니다.
 *
 * 🔵 **주소는 안 고릅니다** — 랩의 환경은 언제나 공인 주소입니다.
 */
export function NewEnv({ slot, plan, domain, host, busy, blocked, onUp }: {
  slot: number; plan: Plan; domain: string | null; host: Host | null;
  busy: boolean; blocked: string | null; onUp: () => void;
}) {
  const { data: refs } = useGetRefsSuspense();
  const [, redraw] = React.useReducer((x: number) => x + 1, 0);
  const [envSvc, setEnvSvc] = React.useState<Svc>("server");
  const [k, setK] = React.useState("");
  const [v, setV] = React.useState("");

  const touch = (f: () => void) => { f(); redraw(); };


  // 기본값 dev 는 박스에서 못 풉니다(fetch 불가). ECR 에 가장 최근 올라간 SHA 로 바꿉니다.
  for (const s of ["server", "ai"] as const) {
    const top = refs[s]?.past?.[0]?.sha;
    if (plan.refs[s] === "dev" && top) plan.refs[s] = top;
  }
  const find = (svc: string, name: string): Branch | undefined =>
    refs[svc]?.branches.find((b) => b.name === name)
    ?? (refs[svc]?.past?.some((q) => q.sha === name) ? { name, sha: name, when: "", ecr: true } : undefined);
  const bake = SVCS.filter((s) => s !== "web").filter((s) =>
    plan.refs[s] === "local" || find(s, plan.refs[s])?.ecr === false);
  const unknown = SVCS.filter((s) => s !== "web").filter((s) =>
    plan.refs[s] !== "local" && find(s, plan.refs[s])?.ecr == null);
  const mins = bake.includes("server") ? "8~12분" : bake.length ? "3~5분" : "1~2분";
  const envRows = SVCS.flatMap((s) =>
    Object.entries(plan.env[s]).map(([key, val]) => [s, key, val] as const));
  const free = host ? Math.max(0, host.mem.total - host.mem.used) : null;
  const tight = free !== null && free < ENV_MiB;
  const realOnes = VENDORS.filter((x) => !plan.fake.includes(x.id));

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="flex flex-col gap-6">
        <Section 제목="버전">
          <div className="flex flex-col gap-3">
            {SVCS.map((svc) => {
              // server·ai 는 박스가 fetch 를 못 해 브랜치 이름이 안 풀립니다. ECR SHA 만 냅니다.
              const list = svc === "web" ? refs[svc]?.branches ?? [] : [];
              const cur = find(svc, plan.refs[svc]);
              return (
                <div key={svc} className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-3">
                  <span className="tag">{svc}</span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Select value={plan.refs[svc]}
                      onValueChange={(val) => touch(() => { plan.refs[svc] = String(val); })}>
                      <SelectTrigger className="h-9 w-full font-mono"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="local">로컬</SelectItem>
                        {(refs[svc]?.past ?? []).length > 0 && (
                          <div className="mt-1 border-t border-line-soft px-2 pt-1.5 pb-0.5
                                          text-[11px] tracking-[.08em] text-faint">
                            ECR 최신순
                          </div>
                        )}
                        {(refs[svc]?.past ?? []).map((q) => (
                          <SelectItem key={q.sha} value={q.sha}>
                            <span className="flex min-w-0 items-baseline gap-2">
                              <span className="font-mono">{q.sha.slice(0, 8)}</span>
                              <span className="min-w-0 truncate text-[12.5px] text-muted-foreground">{q.subject}</span>
                              <span className="shrink-0 text-[12px] text-muted-foreground">{q.when}</span>
                            </span>
                          </SelectItem>
                        ))}
                        {list.map((b) => (
                          <SelectItem key={b.name} value={b.name}>
                            <span className="flex min-w-0 items-baseline gap-2">
                              <span className="min-w-0 truncate font-mono">{b.name}</span>
                              <span className="shrink-0 text-[12.5px] text-muted-foreground">
                                {b.ecr === true ? "ECR 있음" : b.ecr === false ? "구워야 함" : "확인 못 함"}
                                {b.when ? ` · ${b.when}` : ""}
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="flex items-center gap-1.5 text-[12px] text-faint">
                      {svc !== "web" && plan.refs[svc] !== "local" && (
                        cur?.ecr === true ? <span className="text-ok">ECR</span>
                        : cur?.ecr === false ? <span className="text-warn">빌드</span>
                        : <span className="text-warn">ECR 미확인</span>
                      )}
                      {(svc === "web" || plan.refs[svc] === "local") && NOTE[svc]}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Section>

        <Section 제목="바깥">
          <div className="border-y border-line">
            {VENDORS.map((v0, i) => {
              const fake = plan.fake.includes(v0.id);
              return (
                <div key={v0.id}
                  className={cn("grid grid-cols-[88px_auto_minmax(0,1fr)] items-center gap-3 px-1 py-1.5",
                    i > 0 && "border-t border-line-soft")}>
                  <span className="text-[13px] text-ink">{v0.일}</span>
                  <Pair fake={fake}
                    onReal={() => touch(() => { plan.fake = plan.fake.filter((x) => x !== v0.id); })}
                    onFake={() => touch(() => { if (!fake) plan.fake = [...plan.fake, v0.id]; })} />
                  <span className="min-w-0 text-[12px] leading-snug">
                    {fake
                      ? <span className="text-faint">{v0.업체} 대역</span>
                      : <><span className="text-body">{v0.업체}</span><span className="text-faint"> · {v0.값}</span></>}
                  </span>
                </div>
              );
            })}
          </div>
        </Section>

        <Section 제목="환경변수">
          <div className="flex flex-col gap-2">
            {envRows.length > 0 && (
              <div className="border-y border-line">
                {envRows.map(([s, key, val], i) => (
                  <div key={`${s}:${key}`}
                    className={cn("flex items-center gap-2.5 px-1 py-1.5 text-[12.5px]",
                      i > 0 && "border-t border-line-soft")}>
                    <span className="tag">{s}</span>
                    <span className="num shrink-0 text-ink">{key}</span>
                    <span className="num min-w-0 flex-1 truncate text-dim">{val}</span>
                    <button type="button" aria-label="빼기" className="shrink-0 text-faint hover:text-bad"
                      onClick={() => touch(() => { delete plan.env[s][key]; })}>
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Select value={envSvc} onValueChange={(x) => setEnvSvc(x as Svc)}>
                <SelectTrigger className="h-8 w-[100px]"><SelectValue /></SelectTrigger>
                <SelectContent>{SVCS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
              <input value={k} onChange={(e) => setK(e.target.value.toUpperCase())}
                placeholder="OUTBOX_PUBLISH_INTERVAL" className={FIELD + " w-full sm:w-[236px]"} />
              <input value={v} onChange={(e) => setV(e.target.value)}
                placeholder="PT5S" className={FIELD + " w-[128px]"} />
              <Button size="sm" variant="secondary" disabled={!k.trim() || !v.trim()}
                onClick={() => touch(() => { plan.env[envSvc][k.trim()] = v; setK(""); setV(""); })}>
                추가
              </Button>
            </div>
          </div>
        </Section>
      </div>

      <aside className="flex flex-col gap-3 border-t border-line pt-4 lg:sticky lg:top-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <div className="flex flex-col gap-2">
          <span className="num text-[15px] font-semibold text-ink">env-00{slot}</span>
          <Row 이름="주소" 값={<span className="num text-dim">{domain ? `env-00${slot}.${domain}` : "공인 주소"}</span>} />
          {SVCS.map((s) => (
            <Row key={s} 이름={s}
              값={plan.refs[s] === "local"
                ? <span className="text-warn">로컬</span>
                : <span className="num text-ink">{/^[0-9a-f]{40}$/.test(plan.refs[s])
                    ? plan.refs[s].slice(0, 8) : plan.refs[s]}</span>} />
          ))}
          <Row 이름="바깥" 값={
            plan.fake.length === 0
              ? <span className="text-ink">진짜</span>
              : realOnes.length === 0
                ? <span className="text-warn">가짜</span>
                : <span className="text-warn">
                    가짜 {VENDORS.filter((x) => plan.fake.includes(x.id)).map((x) => x.일).join(" · ")}
                  </span>} />
          {envRows.length > 0 && <Row 이름="환경변수" 값={<span className="num text-dim">{envRows.length}</span>} />}
        </div>

        <Row 이름="시간" 값={<span className={cn("num", bake.length ? "text-warn" : "text-body")}>
          {mins}{bake.length ? ` · ${bake.join("·")} 빌드` : ""}</span>} />
        {unknown.length > 0 && <Row 이름="ECR" 값={<span className="num text-warn">확인 못 함 {unknown.join("·")}</span>} />}
        {plan.fake.length === 0 && <Row 이름="과금" 값={<span className="text-warn">업체 3 실제 호출</span>} />}

        <Button className="w-full" onClick={onUp} loading={busy} disabled={tight || !!blocked}>
          env-00{slot} 띄우기
        </Button>

        {blocked && <p className="text-[12px] text-warn">{blocked}</p>}
        {free !== null && (
          <p className={cn("num text-[12px]", tight ? "text-warn" : "text-faint")}>램 {fmtSize(free)} / {fmtSize(ENV_MiB)}</p>
        )}
      </aside>
    </div>
  );
}
