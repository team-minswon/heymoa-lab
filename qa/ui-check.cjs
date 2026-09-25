// 관제 화면 확인(명세 5단계). 박스에서:
//   docker run --rm --network host -v $PWD/qa:/w -v $PWD/qa/node_modules:/w/node_modules:ro -e BASE=http://127.0.0.1:7070 \
//     -e OUT=/w/runs/.ui-check -w /w mcr.microsoft.com/playwright:v1.61.1-noble node ui-check.cjs
// 읽기만 합니다(POST 없음). 줄마다 PASS/FAIL, 끝에 FAIL 수로 exit.
const { chromium } = require("@playwright/test");
const fs = require("fs");
const BASE = process.env.BASE ?? "http://127.0.0.1:7070";
const OUT = (process.env.OUT ?? "/tmp/ui-check") + "/";
const TOKEN = "20260925T025221Z", STALE = "20260924T043522Z";
const SHOTS = process.env.SHOTS_RUN ?? "20260925T114718Z";    // 캡처 셋 이상
const SYNC = process.env.SYNC_RUN ?? "20260925T112102Z";      // two-accounts, S1 영상 A·B
const SOUND = process.env.SOUND_RUN ?? "20260925T130321Z";    // smoke, F1 녹음 두 세션·video-start 있음
const GONE = process.env.GONE_RUN ?? "20260925T111617Z";       // smoke, 그 뒤 env-002 데이터를 새로 띄워 DB 에 노트가 없음·sound.json 없음
fs.mkdirSync(OUT, { recursive: true });

let fail = 0;
const ok = (name, cond, extra = "") => { if (!cond) fail++; console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`); };
const tryit = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e).split("\n")[0].slice(0, 160)); } };

(async () => {
  const b = await chromium.launch();
  const ctxOf = async (w, h = w < 500 ? 844 : 900) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, locale: "ko-KR", timezoneId: "Asia/Seoul",
      extraHTTPHeaders: { "cf-access-authenticated-user-email": "ui-check@local" } });
    await ctx.addInitScript(() => {
      window.__copied = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { window.__copied.push(t); } }, configurable: true });
    });
    return ctx;
  };
  // 상태(/api/state)는 docker 를 읽어 몇 초 걸립니다 — 뼈대가 아니라 화면이 뜬 뒤에 잽니다.
  const settle = async (page) => { await page.locator("h1").first().waitFor({ timeout: 20000 }).catch(() => {}); await page.waitForTimeout(1200); };
  const inView = async (loc, H) => { const r = await loc.first().boundingBox({ timeout: 3000 }).catch(() => null); return !!r && r.y >= 0 && r.y + r.height <= H; };

  // ── 원인 카드 (390×844) ──
  for (const [id, ref, rule] of [[TOKEN, "F1.1", "infra/token"], [STALE, "F1.8", "infra/stale"]]) {
    const ctx = await ctxOf(390); const page = await ctx.newPage();
    await page.goto(`${BASE}/qa/run/${id}`); await settle(page);
    await page.screenshot({ path: `${OUT}m390-${id}.png` });
    const card = page.locator("article[data-cause]").first();
    const box = await card.boundingBox({ timeout: 3000 }).catch(() => null);
    ok(`${id} 원인 카드 윗변 < 844`, !!box && box.y < 844, box ? `y=${Math.round(box.y)}` : "카드 없음");
    ok(`${id} ${ref} 스크롤 없이 보임`, await inView(card.getByText(ref, { exact: true }), 844));
    ok(`${id} ${rule} 스크롤 없이 보임`, await inView(card.getByText(rule, { exact: true }), 844));
    ok(`${id} [why 복사] 스크롤 없이 보임`, await inView(card.getByRole("button", { name: "why 복사" }), 844));
    ok(`${id} [링크 복사] 스크롤 없이 보임`, await inView(card.getByRole("button", { name: "링크 복사" }), 844));
    if (id === TOKEN) {
      const ev = await card.locator("[data-evidence]").allTextContents().catch(() => []);
      ok(`${id} 증거 줄에 session=expired`, ev.join("\n").includes("session=expired"));
      await tryit(`${id} why 복사는 한 줄`, async () => {
        await card.getByRole("button", { name: "why 복사" }).click({ timeout: 3000 });
        const c = await page.evaluate(() => window.__copied);
        ok(`${id} why 복사는 한 줄`, c.length === 1 && c[0] === `heymoa-lab: ./lab qa why ${id}#${ref}`, JSON.stringify(c));
        await card.getByRole("button", { name: "링크 복사" }).click({ timeout: 3000 });
        const d = await page.evaluate(() => window.__copied);
        ok(`${id} 링크 복사`, d[1] === `https://lab.realillust.com/qa/run/${id}?at=${ref}`, JSON.stringify(d[1]));
      });
    }
    ok(`${id} scrollWidth ≤ 390`, await page.evaluate(() => document.documentElement.scrollWidth) <= 390);
    await ctx.close();
  }

  // ── 폭 390 ──
  for (const p of ["/qa", "/qa?flow=smoke", "/qa?cause=infra/token", "/env/1"]) {
    const ctx = await ctxOf(390); const page = await ctx.newPage();
    await page.goto(BASE + p); await settle(page);
    await page.screenshot({ path: `${OUT}m390${p.replace(/[/?=&]+/g, "-")}.png` });
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    ok(`${p} scrollWidth ≤ 390`, w <= 390, `${w}`);
    if (p === "/qa?cause=infra/token") {
      const rows = await page.locator("section[aria-label=기록] [role=link]").count();
      const other = await page.locator("section[aria-label=기록] [data-rule]:not([data-rule='infra/token'])").count();
      const mine = await page.locator("section[aria-label=기록] [data-rule='infra/token']").count();
      ok("/qa?cause=infra/token 줄이 그 규칙만", rows > 0 && mine > 0 && other === 0, `줄 ${rows} · 그 규칙 ${mine} · 다른 규칙 ${other}`);
    }
    if (p === "/qa") {
      const t = await page.locator("[role=radiogroup][aria-label=조합]").first().innerText().catch(() => "");
      ok("/qa 조합 카드에 통과·실패·인프라 수", /통과 \d+/.test(t) && /실패 \d+/.test(t) && /인프라 \d+/.test(t), t.replace(/\s+/g, " ").slice(0, 120));
    }
    await ctx.close();
  }

  // ── 뒤로가기 다섯 (1440) ──
  const back = async (name, start, act) => tryit(name, async () => {
    const ctx = await ctxOf(1440); const page = await ctx.newPage();
    await page.goto(BASE + start); await settle(page);
    const before = page.url();
    await act(page); await page.waitForTimeout(1200);
    const moved = page.url();
    await page.goBack(); await page.waitForTimeout(1200);
    const got = page.url();
    ok(name, moved !== before && got === before, `처음 ${before.replace(BASE, "")} · 이동 ${moved.replace(BASE, "")} · 뒤로 ${got.replace(BASE, "")}`);
    await ctx.close();
  });
  await back("뒤로: 목록→상세", "/qa?state=fail", (p) => p.locator("section[aria-label=기록] [role=link]").first().click({ timeout: 3000 }));
  await back("뒤로: 탭", `/qa/run/${TOKEN}`, (p) => p.getByRole("tab", { name: "로그" }).click({ timeout: 3000 }));
  await back("뒤로: 거르기", "/qa", (p) => p.locator("section[aria-label=기록] button[data-rule]").first().click({ timeout: 3000 }));
  await back("뒤로: 흐름", "/qa", (p) => p.getByRole("button", { name: /흐름$/ }).first().click({ timeout: 3000 }));
  await back("뒤로: 단계 펼침(replace)", "/qa", async (p) => {
    await p.locator("section[aria-label=기록] [role=link]", { hasText: TOKEN }).first().click({ timeout: 3000 });
    await settle(p);
    await p.locator("article[data-cause]").first().getByRole("button", { name: "F1.1", exact: true }).click({ timeout: 3000 });
  });

  // ── ?at= 유지 ──
  await tryit("?at= 새로고침에서 유지", async () => {
    const ctx = await ctxOf(1440); const page = await ctx.newPage();
    await page.goto(`${BASE}/qa/run/${TOKEN}?at=F1.1`); await settle(page);
    await page.reload(); await settle(page);
    const open = await page.locator("[data-step='F1.1'][data-open]").count();
    ok("?at= 새로고침에서 유지", page.url().endsWith("?at=F1.1") && open > 0, page.url());
    await page.screenshot({ path: `${OUT}at-F1.1.png` });
    await ctx.close();
  });

  // ── 라이트박스 ──
  await tryit("라이트박스", async () => {
    const ctx = await ctxOf(1440); const page = await ctx.newPage();
    let popups = 0; ctx.on("page", () => popups++);
    await page.goto(`${BASE}/qa/run/${SHOTS}?tab=shots`); await settle(page);
    await page.locator("[data-shot]").first().click({ timeout: 3000 });
    const dlg = page.getByRole("dialog", { name: "보기" });
    await dlg.waitFor({ timeout: 3000 });
    ok("라이트박스 열림", true);
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(300);
    const pos = await dlg.locator("[data-pos]").innerText();
    ok("ArrowRight 두 번 → 세 번째", /^3\//.test(pos.trim()), pos);
    ok("?shot= 이 주소에", /[?&]shot=/.test(page.url()), page.url());
    await page.screenshot({ path: `${OUT}lightbox.png` });
    const deep = page.url();
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    ok("Esc → 닫힘", await dlg.count() === 0 && !/[?&]shot=/.test(page.url()), page.url());
    await page.goto(deep); await settle(page);
    ok("?shot= 딥링크로 바로 열림", await page.getByRole("dialog", { name: "보기" }).count() === 1);
    ok("새 창 0개", popups === 0, `${popups}`);
    await ctx.close();
  });

  // ── 동시 보기 ──
  await tryit("동시 보기", async () => {
    const ctx = await ctxOf(1440); const page = await ctx.newPage();
    await page.goto(`${BASE}/qa/run/${SYNC}?sync=S1&t=53`); await settle(page);
    const dlg = page.getByRole("dialog", { name: "동시 보기" });
    await dlg.waitFor({ timeout: 5000 });
    const vids = dlg.locator("video");
    ok("동시 보기 영상 둘", await vids.count() === 2);
    // 영상 길이를 받고(webm 은 끝까지 한 번 보냄) t 로 옮긴 뒤에 잽니다 — 뼈대가 뜬 직후엔 둘 다 0 입니다.
    await page.waitForFunction(() => { const v = [...document.querySelectorAll("[role=dialog] video")]; return v.length === 2 && v.some((x) => x.currentTime > 0); }, null, { timeout: 15000 }).catch(() => {});
    const st = await page.evaluate(() => {
      const v = [...document.querySelectorAll("[role=dialog] video")];
      return { t: v.map((x) => x.currentTime), off: v.map((x) => Number(x.dataset.offset)) };
    });
    // 벽시계 t=53 에서 영상마다 currentTime = 53 − (그 영상 시작 − 가장 이른 시작)
    const diff = Math.abs((st.t[0] - st.t[1]) - (st.off[1] - st.off[0]));
    ok("t=53 에서 두 영상 차이 = 시작 차이(±0.5초)", diff <= 0.5 && Math.abs(Math.max(...st.t.map((t, i) => t + st.off[i])) - 53) <= 0.5, JSON.stringify(st));
    await page.screenshot({ path: `${OUT}sync.png` });
    const tick = dlg.locator("[data-tick]").nth(1);
    const to = Number(await tick.getAttribute("data-tick"));
    await tick.click(); await page.waitForTimeout(600);
    const st2 = await page.evaluate(() => [...document.querySelectorAll("[role=dialog] video")].map((x) => x.currentTime + Number(x.dataset.offset)));
    ok("눈금 누르면 두 영상이 같이 이동", st2.every((t) => Math.abs(t - to) <= 0.5), `${to} ${JSON.stringify(st2)}`);
    await ctx.close();
  });

  // ── 목록 판정 딱지: 통과·건너뜀은 없음, 가짜 실행의 실패는 「가짜-제외」 흐리게 ──
  await tryit("목록 딱지", async () => {
    const ctx = await ctxOf(1440); const page = await ctx.newPage();
    await page.goto(`${BASE}/qa`); await settle(page);
    const row = (id) => page.locator(`[role=link][aria-label^="${id}"]`).first();
    for (const id of ["20260925T114718Z", "20260925T111617Z"]) {
      const t = await row(id).innerText({ timeout: 3000 });
      ok(`${id} 채팅·전사 딱지 없음`, !/채팅|전사/.test(t), t.replace(/\s+/g, " ").slice(0, 120));
    }
    const r = row("20260925T092015Z");
    const t = await r.innerText({ timeout: 3000 });
    const red = await r.locator(".text-bad").count();
    ok("092015Z 가짜 실행: 「채팅 가짜-제외」, 빨강 없음", /채팅 가짜-제외/.test(t) && red === 0, `${t.replace(/\s+/g, " ").slice(0, 120)} red=${red}`);
    await r.screenshot({ path: `${OUT}list-badge.png` });
    await ctx.close();
  });

  // ── 소리·전사·화자 줄 (F1 영상 라이트박스) ──
  await tryit("소리 줄", async () => {
    const ctx = await ctxOf(1440); const page = await ctx.newPage();
    const run = await (await ctx.request.get(`${BASE}/api/qa/run/${SOUND}`)).json();
    const snd = await (await ctx.request.get(`${BASE}/api/qa/run/${SOUND}/sound`)).json();
    const vid = run.files.filter((f) => /^pw\/[^/]*-F1-.*\.webm$/.test(f.path)).sort((x, y) => y.size - x.size)[0];
    await page.goto(`${BASE}/qa/run/${SOUND}?shot=${encodeURIComponent(vid.path)}`); await settle(page);
    const lane = page.locator("[data-sound]");
    await lane.waitFor({ timeout: 15000 });
    const aud = page.locator("[data-sound] audio");
    ok("F1 소리 줄과 세션 audio", await aud.count() === snd.notes.find((n) => n.test === "F1").sessions.length, `${await aud.count()}`);
    const at = await aud.evaluateAll((els) => els.map((e) => Number(e.dataset.at)));
    const dur = snd.notes.find((n) => n.test === "F1").sessions.map((x) => x.samples / x.rate);
    ok("세션 사이 무음 구간(둘째 시작 > 첫째 끝)", at.length < 2 || at[1] > at[0] + dur[0] + 0.5, `${at} ${dur}`);
    // 「녹음 시작」 누른 단계의 시각과 소리 시작(세션 started_at)
    const rec = run.steps.filter((x) => x.step_id?.startsWith("F1.") && /녹음/.test(x.title) && x.t0)[0];
    const s0 = Date.parse(snd.notes.find((n) => n.test === "F1").sessions[0].startedAt);
    const gap = rec ? Math.min(...[rec.t0, rec.t1].filter(Boolean).map((t) => Math.abs(Date.parse(t) - s0))) / 1000 : NaN;
    ok("녹음 단계 시각 − 소리 시작 ≤ 1초", gap <= 1, `${rec?.step_id} ${gap}s`);
    const want = at[0] + 10;
    await page.evaluate((x) => { const v = document.querySelector("[role=dialog] video"); v.pause(); v.currentTime = x; }, want);
    await page.waitForTimeout(800);
    const a0 = await aud.first().evaluate((e) => e.currentTime);
    ok("영상 t 이동 → audio.currentTime 같이(±0.3초)", Math.abs(a0 - 10) <= 0.3, `audio=${a0.toFixed(2)} want=10`);
    const seg = page.locator("[data-seg]").nth(5);
    const to = Number(await seg.getAttribute("data-seg"));
    await seg.click(); await page.waitForTimeout(800);
    const st = await page.evaluate(() => ({ v: document.querySelector("[role=dialog] video").currentTime, a: [...document.querySelectorAll("[data-sound] audio")].map((e) => [Number(e.dataset.at), e.currentTime]) }));
    const own = st.a.filter(([x]) => x <= to).pop();
    ok("전사 조각 클릭 → 영상·소리가 그 시작으로", Math.abs(st.v - to) <= 0.5 && own && Math.abs(own[0] + own[1] - to) <= 0.5, `${to} ${JSON.stringify(st)}`);
    ok("가짜 soniox 면 「가짜 전사」", !run.fakes.includes("soniox") || await lane.getByText("가짜 전사").count() === 1);
    await page.screenshot({ path: `${OUT}sound.png` });
    const w = await ctx.request.get(`${BASE}/api/qa/run/${SOUND}/audio/${snd.notes[0].sessions[0].id}.wav`);
    const head = (await w.body()).subarray(0, 4).toString();
    ok("wav 라우트 RIFF", w.status() === 200 && head === "RIFF" && w.headers()["content-type"] === "audio/wav", `${w.status()} ${head}`);
    await ctx.close();
  });

  // ── DB 가 비고 sound.json 도 없는 실행: 원고 wav 를 「녹음 시작」 단계에 「원고(추정)」로 ──
  await tryit("원고(추정)", async () => {
    const ctx = await ctxOf(1440); const page = await ctx.newPage();
    const run = await (await ctx.request.get(`${BASE}/api/qa/run/${GONE}`)).json();
    const snd = await (await ctx.request.get(`${BASE}/api/qa/run/${GONE}/sound`)).json();
    ok("gone 사유와 원고 길이", !!snd.gone && snd.script?.sec > 0 && snd.notes.length === 0, JSON.stringify(snd).slice(0, 160));
    const vid = run.files.filter((f) => /^pw\/[^/]*-F1-.*\.webm$/.test(f.path)).sort((x, y) => y.size - x.size)[0];
    await page.goto(`${BASE}/qa/run/${GONE}?shot=${encodeURIComponent(vid.path)}`); await settle(page);
    const lane = page.locator("[data-sound]");
    await lane.waitFor({ timeout: 15000 });
    const src = await lane.locator("audio").evaluateAll((els) => els.map((e) => e.getAttribute("src")));
    const label = await lane.locator("button[aria-pressed]").innerText();
    ok("소리 줄이 원고 wav·「원고(추정)」", src.length === 1 && src[0].endsWith("/script.wav") && label.trim() === "원고(추정)" && await lane.locator("[data-guess]").count() === 1, `${src} ${label}`);
    ok("DB 없으면 전사·화자 줄 없음", await lane.getByText("화자", { exact: true }).count() === 0);
    await lane.screenshot({ path: `${OUT}sound-script.png` });
    await ctx.close();
  });

  await b.close();
  console.log(`FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
