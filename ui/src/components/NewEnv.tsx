import * as React from "react";
import { CircleCheck, Hammer, CircleAlert, Plus, X, Rocket } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { getRefs, type Branch, type Refs } from "@/lib/api";
import { fmtSize } from "@/components/Meter";
import { ENV_MiB } from "@/lib/lab";
import { cn } from "@/lib/utils";
import type { Host } from "@/lib/box";

const SVCS = ["server", "ai", "web"] as const;
export type Svc = (typeof SVCS)[number];

/** 밖으로 나가는 셋. **기본은 진짜**이고, 가짜는 실패·지연을 만들어 볼 때 고릅니다. */
const VENDORS = [
  { id: "pyannote", 일: "화자 분리", 업체: "pyannote", 값: "회의 시간만큼 과금",
    가짜: "webhook 을 대신 침 · 실패·지연·시계차를 노브로" },
  { id: "soniox", 일: "실시간 전사", 업체: "Soniox", 값: "시간당 $0.12",
    가짜: "정해진 글을 흘려보냄 · 끊김·무응답을 노브로" },
  { id: "llm", 일: "모델 호출", 업체: "OpenRouter", 값: "토큰만큼 과금",
    가짜: "게이트웨이를 대신함 · 같은 질문에 같은 답" },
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
  refs: { server: "dev", ai: "dev", web: "local" },
  fake: [],
  env: { server: {}, ai: {}, web: {} },
});

const NOTE: Record<string, string> = {
  server: "코틀린 · 빌드 5~8분",
  ai: "파이썬 · 빌드 1~2분",
  web: "이미지 없음 · 언제나 로컬 소스를 빌드",
};

/** `components/ui` 에 input 이 없습니다 — 하나 때문에 primitive 를 늘리지 않습니다. */
const FIELD = "h-8 rounded-control border border-input bg-sunk px-2.5 font-mono text-[12.5px] " +
  "text-ink placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-[color:var(--ring)]";

function Section({ 제목, 설명, children }: {
  제목: string; 설명: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-[13px] font-semibold tracking-[.02em] text-ink">{제목}</h2>
        <p className="text-[12px] leading-relaxed text-faint">{설명}</p>
      </div>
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
          fake ? "bg-[color:var(--lab-accent)]/15 text-[color:var(--lab-accent)]" : "bg-sunk text-faint hover:text-dim")}>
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
  const [refs, setRefs] = React.useState<Refs | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [, redraw] = React.useReducer((x: number) => x + 1, 0);
  const [envSvc, setEnvSvc] = React.useState<Svc>("server");
  const [k, setK] = React.useState("");
  const [v, setV] = React.useState("");

  React.useEffect(() => { getRefs().then(setRefs).catch((e) => setErr(String(e))); }, []);
  const touch = (f: () => void) => { f(); redraw(); };

  if (err) return <p className="text-[13.5px] text-bad">브랜치 목록 못 받음 — {err}</p>;
  if (!refs) return <p className="text-[13.5px] text-dim">브랜치 읽는 중…</p>;

  const find = (svc: string, name: string): Branch | undefined =>
    refs[svc]?.branches.find((b) => b.name === name);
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
    <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1fr)_268px]">
      {/* ═══════════ 왼쪽: 정하는 것 ═══════════ */}
      <div className="flex flex-col gap-7">
        <Section 제목="버전" 설명="저장소별로 무엇을 띄울지. ECR 에 이미지가 있으면 빌드 생략.">
          <div className="flex flex-col gap-3">
            {SVCS.map((svc) => {
              const list = refs[svc]?.branches ?? [];
              const cur = find(svc, plan.refs[svc]);
              return (
                <div key={svc} className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-3">
                  <span className="tag">{svc}</span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Select value={plan.refs[svc]}
                      onValueChange={(val) => touch(() => { plan.refs[svc] = String(val); })}>
                      <SelectTrigger className="h-9 w-full font-mono"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="local">로컬 — 박스에 받아 둔 소스를 그대로 빌드</SelectItem>
                        {(refs[svc]?.past ?? []).length > 0 && (
                          <div className="mt-1 border-t border-line-soft px-2 pt-1.5 pb-0.5
                                          text-[11px] tracking-[.08em] text-faint">
                            지난 dev · 되돌아가 볼 지점
                          </div>
                        )}
                        {(refs[svc]?.past ?? []).map((q) => (
                          <SelectItem key={q.sha} value={q.sha}>
                            <span className="font-mono">{q.sha.slice(0, 8)}</span>
                            <span className="ml-2 max-w-[22ch] truncate text-[12.5px] text-muted-foreground">
                              {q.subject}
                            </span>
                            <span className="ml-2 text-[12px] text-muted-foreground">{q.when}</span>
                          </SelectItem>
                        ))}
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
                      {svc !== "web" && plan.refs[svc] !== "local" && (
                        cur?.ecr === true ? <><CircleCheck className="size-3 text-ok" />바로 기동</>
                        : cur?.ecr === false ? <><Hammer className="size-3 text-warn" />빌드 필요</>
                        : <><CircleAlert className="size-3 text-warn" />ECR 확인 못 함</>
                      )}
                      {(svc === "web" || plan.refs[svc] === "local") && NOTE[svc]}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Section>

        <Section 제목="바깥"
          설명={<>밖으로 나가는 셋. <b className="text-dim">기본은 진짜</b>, 가짜는 실패·지연을 만들어 볼 때.
            컨테이너 구성이 달라져서 <b className="text-dim">띄운 뒤에는 못 바꿉니다</b>.</>}>
          <div className="overflow-hidden rounded-block border border-line">
            {VENDORS.map((v0, i) => {
              const fake = plan.fake.includes(v0.id);
              return (
                <div key={v0.id}
                  className={cn("grid grid-cols-[104px_auto_minmax(0,1fr)] items-center gap-3 px-3.5 py-2.5",
                    i > 0 && "border-t border-line-soft",
                    fake ? "bg-[color:var(--lab-accent)]/6" : "bg-panel")}>
                  <span className="text-[13px] text-ink">{v0.일}</span>
                  <Pair fake={fake}
                    onReal={() => touch(() => { plan.fake = plan.fake.filter((x) => x !== v0.id); })}
                    onFake={() => touch(() => { if (!fake) plan.fake = [...plan.fake, v0.id]; })} />
                  <span className="min-w-0 text-[12px] leading-snug">
                    {fake
                      ? <span className="text-faint">{v0.가짜}</span>
                      : <><b className="text-ink">{v0.업체}</b><span className="text-dim"> · {v0.값}</span></>}
                  </span>
                </div>
              );
            })}
          </div>
        </Section>

        <Section 제목="환경변수"
          설명={<>그 저장소에만 주는 값. <span className="num">application.yml</span> 의 같은 프로퍼티보다
            <b className="text-dim"> 우선</b>입니다 — server 는 relaxed binding 이라 아무 프로퍼티나
            (<span className="num">outbox.publish.interval</span> → <span className="num">OUTBOX_PUBLISH_INTERVAL</span>).</>}>
          <div className="flex flex-col gap-2">
            {envRows.length > 0 && (
              <div className="overflow-hidden rounded-block border border-line">
                {envRows.map(([s, key, val], i) => (
                  <div key={`${s}:${key}`}
                    className={cn("flex items-center gap-2.5 bg-panel px-3.5 py-2 text-[12.5px]",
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
                placeholder="OUTBOX_PUBLISH_INTERVAL" className={FIELD + " w-[236px]"} />
              <input value={v} onChange={(e) => setV(e.target.value)}
                placeholder="PT5S" className={FIELD + " w-[128px]"} />
              <Button size="sm" variant="secondary" disabled={!k.trim() || !v.trim()}
                onClick={() => touch(() => { plan.env[envSvc][k.trim()] = v; setK(""); setV(""); })}>
                <Plus className="size-3.5" /> 추가
              </Button>
            </div>
            {/* 🔴 **거절하는 자리를 미리 말해 둡니다.** 안 적어 두면 띄우기가 실패한 뒤에야
                압니다 -- 그런데 조용히 버리는 것보다는 실패가 낫습니다. 랩이 예전에 web 에
                안 읽히는 환경변수 다섯을 넣어 두고 몇 주를 보낸 적이 있습니다. */}
            <p className="text-[12px] leading-relaxed text-faint">
              <b className="text-warn">거절되는 이름 둘</b> — compose 가 이미 정하는 키
              (<span className="num">SPRING_PROFILES_ACTIVE</span> 같은 것),
              web 이 소스에서 안 읽는 이름 (<span className="num">process.env.KEY</span> 가 있어야 읽습니다).
              조용히 버리는 대신 <b className="text-dim">띄우기를 실패시킵니다</b>.
            </p>
          </div>
        </Section>
      </div>

      {/* ═══════════ 오른쪽: 무엇이 뜨나 · 누르는 곳 ═══════════ */}
      <aside className="flex flex-col gap-3 rounded-panel border border-line bg-panel p-4 lg:sticky lg:top-6">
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
                ? <span className="text-[color:var(--lab-accent)]">가짜</span>
                : <span className="text-[color:var(--lab-accent)]">
                    가짜 {VENDORS.filter((x) => plan.fake.includes(x.id)).map((x) => x.일).join(" · ")}
                  </span>} />
          {envRows.length > 0 && <Row 이름="환경변수" 값={<span className="num text-dim">{envRows.length}</span>} />}
        </div>

        <div className="h-px bg-line-soft" />

        <div className={cn("rounded-block border px-3 py-2 text-[12.5px] leading-relaxed",
          bake.length ? "border-[color:var(--lab-warn)]/30 bg-[color:var(--lab-warn)]/8"
                      : "border-[color:var(--lab-ok)]/30 bg-[color:var(--lab-ok)]/8")}>
          <b className={cn("font-semibold", bake.length ? "text-warn" : "text-ok")}>대략 {mins}</b>
          <span className="text-dim">
            {bake.length ? ` · ${bake.join(" · ")} 빌드` : " · 전부 ECR"}
          </span>
          {unknown.length > 0 && <div className="mt-0.5 text-faint">ECR 확인 못 함: {unknown.join(" · ")}</div>}
        </div>

        {plan.fake.length === 0 && (
          <p className="text-[12px] leading-relaxed text-warn">
            업체 셋 전부 실제 호출 · 쓴 만큼 과금됩니다.
          </p>
        )}

        {/* 🔵 **버튼이 무엇을 만드는지 이름으로 말합니다.** 「띄웁니다」로만 두면
            사이드바의 「새 환경」과 겹쳐 **두 번 누르는 느낌**이 납니다 -- 그건 이동이고
            여기가 실제로 돈과 시간을 쓰는 자리입니다. */}
        <Button size="lg" className="w-full" onClick={onUp} loading={busy} disabled={tight || !!blocked}>
          <Rocket /> env-00{slot} 띄우기
        </Button>

        {blocked && <p className="text-[12px] leading-relaxed text-warn">{blocked}</p>}
        {free !== null && (
          <p className={cn("text-[12px] leading-relaxed", tight ? "text-warn" : "text-faint")}>
            {tight
              ? `램 ${fmtSize(free)} 남음 · 한 벌에 ${fmtSize(ENV_MiB)} 필요`
              : `램 ${fmtSize(free)} 남음 · 한 벌 대략 ${fmtSize(ENV_MiB)}`}
          </p>
        )}
      </aside>
    </div>
  );
}
