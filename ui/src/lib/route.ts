import type { View } from "@/components/Shell";

/**
 * 화면 ↔ 주소. 라우터를 들이지 않고 path 로 화면을, query 로 탭·필터를 싣습니다.
 *   /env/1?tab=deploy · /new · /activity · /qa?state=fail&combo=smoke&page=2 · /qa/run/<RUN ID>?tab=logs&base=<RUN ID> · /ident/<dep_…|data_…>
 * 서버(`platform/server.mjs`)가 이 path 들에 index.html 을 돌려줍니다.
 */
export function parse(loc: Location = location): View | null {
  const p = loc.pathname.replace(/\/+$/, "");
  const q = new URLSearchParams(loc.search);
  let m;
  if ((m = /^\/env\/([1-9])$/.exec(p))) return { kind: "env", slot: Number(m[1]), tab: q.get("tab") === "deploy" ? "deploy" : undefined };
  if (p === "/new") return { kind: "new" };
  if (p === "/activity") return { kind: "activity" };
  if (p === "/qa") return { kind: "qa" };
  if ((m = /^\/qa\/run\/([^/]+)$/.exec(p))) return { kind: "qa-run", id: decodeURIComponent(m[1]), tab: q.get("tab") ?? undefined, base: q.get("base") ?? undefined };
  if ((m = /^\/ident\/([^/]+)$/.exec(p))) return { kind: "ident", id: decodeURIComponent(m[1]) };
  return null;
}

export function toUrl(v: View): string {
  switch (v.kind) {
    case "env": return `/env/${v.slot}${v.tab ? `?tab=${v.tab}` : ""}`;
    case "new": return "/new";
    case "activity": return "/activity";
    case "qa": return "/qa";
    case "qa-run": {
      const q = new URLSearchParams();
      if (v.tab && v.tab !== "summary") q.set("tab", v.tab);
      if (v.base) q.set("base", v.base);
      return `/qa/run/${encodeURIComponent(v.id)}${q.size ? `?${q}` : ""}`;
    }
    case "ident": return `/ident/${encodeURIComponent(v.id)}`;
  }
}

/** 이동은 쌓고(push), 기본값 채우기는 바꿔 끼웁니다(replace). 같은 주소면 아무것도 안 합니다. */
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
