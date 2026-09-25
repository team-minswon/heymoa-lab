import type { View } from "@/components/Shell";

/**
 * 화면 ↔ 주소. 라우터를 들이지 않고 path 로 화면을, query 로 탭·필터를 싣습니다.
 *   /env/1?tab=deploy · /new · /activity · /qa?state=fail&combo=smoke&page=2&cause=infra/token&flow=smoke
 *   /qa/run/<RUN ID>?tab=logs&base=<RUN ID>&at=F1.8&shot=<파일>&sync=S1&t=53 · /ident/<dep_…|data_…>
 * 서버(`platform/server.mjs`)가 이 path 들에 index.html 을 돌려줍니다.
 */
const RUN_KEYS = ["tab", "base", "at", "shot", "sync", "t"] as const;

export function parse(loc: Location = location): View | null {
  const p = loc.pathname.replace(/\/+$/, "");
  const q = new URLSearchParams(loc.search);
  const g = (k: string) => q.get(k) ?? undefined;
  let m;
  if ((m = /^\/env\/([1-9])$/.exec(p))) return { kind: "env", slot: Number(m[1]), tab: q.get("tab") === "deploy" ? "deploy" : undefined };
  if (p === "/new") return { kind: "new" };
  if (p === "/activity") return { kind: "activity" };
  if (p === "/qa") return { kind: "qa", cause: g("cause"), flow: g("flow") };
  if ((m = /^\/qa\/run\/([^/]+)$/.exec(p)))
    return { kind: "qa-run", id: decodeURIComponent(m[1]), ...Object.fromEntries(RUN_KEYS.map((k) => [k, g(k)])) };
  if ((m = /^\/ident\/([^/]+)$/.exec(p))) return { kind: "ident", id: decodeURIComponent(m[1]) };
  return null;
}

export function toUrl(v: View): string {
  switch (v.kind) {
    case "env": return `/env/${v.slot}${v.tab ? `?tab=${v.tab}` : ""}`;
    case "new": return "/new";
    case "activity": return "/activity";
    case "qa": {
      // 목록의 결과·조합·쪽 거르기(replaceQuery 가 쓴 것)는 그대로 두고 원인·흐름만 바꿉니다.
      const q = new URLSearchParams(location.pathname === "/qa" ? location.search : "");
      for (const k of ["cause", "flow"] as const) v[k] ? q.set(k, v[k]!) : q.delete(k);
      return `/qa${q.size ? `?${q}` : ""}`;
    }
    case "qa-run": {
      const q = new URLSearchParams();
      for (const k of RUN_KEYS) if (v[k] && !(k === "tab" && v[k] === "summary")) q.set(k, v[k]!);
      return `/qa/run/${encodeURIComponent(v.id)}${q.size ? `?${q}` : ""}`;
    }
    case "ident": return `/ident/${encodeURIComponent(v.id)}`;
  }
}

/** 이동은 쌓고(push), 기본값 채우기·단계 펼침은 바꿔 끼웁니다(replace). 같은 주소면 아무것도 안 합니다. */
export function navigate(v: View, replace = false) {
  const url = toUrl(v);
  if (url === location.pathname + location.search) return;
  history[replace ? "replaceState" : "pushState"]({ lab: 1 }, "", url);
}

/** 필터처럼 자주 바뀌는 query 는 쌓지 않습니다. 빈 값은 뺍니다. */
export function replaceQuery(values: Record<string, string | undefined>) {
  const q = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(values)) v ? q.set(k, v) : q.delete(k);
  const s = q.toString();
  const url = location.pathname + (s ? `?${s}` : "");
  if (url !== location.pathname + location.search) history.replaceState(history.state, "", url);
}
