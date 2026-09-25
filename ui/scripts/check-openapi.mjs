// 살아 있는 관제의 응답이 platform/openapi.yaml 과 맞는지 봅니다.
//   BASE=http://127.0.0.1:7070 node scripts/check-openapi.mjs
// 명세의 GET 을 전부 부르고(경로 인자는 목록 응답에서 실제 값을 꺼내 채움), 오류 모양도 두 개 봅니다.
// 🔴 POST 는 부르지 않습니다 — 환경을 띄우거나 과금 QA 를 넣습니다.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const BASE = process.env.BASE ?? "http://127.0.0.1:7070";
const spec = parse(readFileSync(new URL("../../platform/openapi.yaml", import.meta.url), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, "spec");

const esc = (s) => s.replaceAll("~", "~0").replaceAll("/", "~1");
const get = async (path) => {
  const r = await fetch(BASE + path, { headers: { "cf-access-authenticated-user-email": "check-openapi@local" } });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, type: r.headers.get("content-type") ?? "", body };
};

// 경로 인자 채우기: 목록에서 실제 식별자를 꺼냅니다.
const qa = (await get("/api/qa")).body;
// base 는 RUN id 만 받습니다 — 대기열에서 끝난 줄(q_…)은 기준 짝에서 뺍니다.
const ran = (qa.runs ?? []).filter((r) => /^\d{8}T\d{6}Z$/.test(r.id));
const state = (await get("/api/state")).body;
const slot = state.slots?.[0]?.slot;
const deps = slot ? (await get(`/api/deploys?slot=${slot}&limit=5`)).body : [];
const fill = {
  "/api/deploys": slot && `/api/deploys?slot=${slot}&limit=5`,
  "/api/ports": slot && `/api/ports?slot=${slot}`,
  "/api/qa/run/{id}": qa.runs?.[0] && `/api/qa/run/${qa.runs[0].id}`,
  "/api/qa/run/{id}/sound": ran[0] && `/api/qa/run/${ran[0].id}/sound`,
  "/api/ident/{id}": deps[0] && `/api/ident/${deps[0].id}`,
};
const extra = [
  ["/api/ident/{id}", state.slots?.[0]?.dataGen && `/api/ident/${state.slots[0].dataGen}`],
  ["/api/qa", "/api/qa?state=fail&page=1&limit=3"],
  ["/api/qa/run/{id}", ran[1] && `/api/qa/run/${ran[0].id}?base=${ran[1].id}`],
  ["/api/qa", slot && `/api/qa?slot=${slot}&period=current`],
  ["/api/qa/catalog", slot && `/api/qa/catalog?slot=${slot}`],
];
// 스트림·파일은 JSON 이 아니라 뺍니다.
const skip = new Set(["/api/env/{slot}/logs", "/api/job/{jobId}/stream", "/api/qa/file/{id}/{path}", "/api/qa/run/{id}/audio/{file}", "/api/qa/run/{id}/script.wav"]);

const cases = [];
for (const [p, ops] of Object.entries(spec.paths)) {
  if (!ops.get || skip.has(p)) continue;
  const url = p in fill ? fill[p] : p;
  cases.push([p, url, 200]);
}
for (const [p, url] of extra) cases.push([p, url, 200]);
cases.push(["/api/qa", "/api/qa?state=zz", 400]);
cases.push(["/api/qa/run/{id}", "/api/qa/run/19990101T000000Z", 404]);

let bad = 0, n = 0;
for (const [p, url, want] of cases) {
  if (!url) { console.log(`?    ${p} — 채울 값이 없습니다(환경·실행이 없음)`); bad++; continue; }
  n++;
  const r = await get(url);
  const resp = spec.paths[p].get.responses[String(want)];
  const ptr = `${resp.$ref ?? `#/paths/${esc(p)}/get/responses/${want}`}/content/application~1json/schema`;
  const validate = ajv.getSchema(`spec${ptr}`);
  const okStatus = r.status === want, okType = r.type.startsWith("application/json");
  const okBody = okStatus && okType && validate(r.body);
  console.log(`${okBody ? "ok  " : "FAIL"} ${r.status} ${url}`);
  if (!okBody) {
    bad++;
    if (!okStatus) console.log(`     status ${r.status} ≠ ${want}`);
    if (!okType) console.log(`     content-type ${r.type}`);
    for (const e of (validate.errors ?? []).slice(0, 8)) console.log(`     ${e.instancePath || "/"} ${e.message} ${JSON.stringify(e.params)}`);
  }
}
// 모양만으로는 못 보는 것: base 를 주면 기준이 그 실행이어야 합니다.
if (ran[1]) {
  n++;
  const r = await get(`/api/qa/run/${ran[0].id}?base=${ran[1].id}`);
  const ok = r.body?.baseline?.id === ran[1].id;
  console.log(`${ok ? "ok  " : "FAIL"} base=${ran[1].id} → baseline.id ${r.body?.baseline?.id ?? "null"}`);
  if (!ok) bad++;
}
// 기간: 지금 기간만 달라고 하면 지난 기간 실행이 섞이면 안 됩니다. 카드 이력도 같습니다.
if (slot) {
  n++;
  const cur = (await get(`/api/qa?slot=${slot}&period=current&limit=100`)).body;
  const period = state.slots[0].deployment?.period;
  const cat = (await get(`/api/qa/catalog?slot=${slot}`)).body;
  const stray = [...cur.runs.filter((r) => !r.currentPeriod || r.slot !== slot || r.period !== period),
    ...cat.combos.flatMap((c) => c.history).filter((h) => h.period !== period)];
  console.log(`${stray.length ? "FAIL" : "ok  "} env-00${slot} 지금 기간 ${period} — 실행 ${cur.runs.length} · 카드 ${cat.combos.reduce((k, c) => k + c.history.length, 0)}${stray.length ? ` · 섞인 것 ${stray.map((r) => r.id).join(",")}` : ""}`);
  if (stray.length) bad++;
}
const ops = Object.values(spec.paths).reduce((k, o) => k + Object.keys(o).length, 0);
console.log(`\n명세 경로 ${Object.keys(spec.paths).length} · 동작 ${ops} · 응답 확인 ${n} · 실패 ${bad}`);
process.exit(bad ? 1 : 0);
