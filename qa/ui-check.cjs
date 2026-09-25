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

  await b.close();
  console.log(`FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
