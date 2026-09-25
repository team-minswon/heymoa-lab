import { test, expect, snap, note, step, real, RUN, WS } from "./kit";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

// 대표 동선. 앞 절반(녹음까지)과 뒤 절반(분석 이후)을 나눕니다 — 분석을 기다리는 동안 앞을 다시 돌 필요가 없게.
// 뒤만 돌리기: QA_NOTE_URL=$(cat qa/runs/<ID>/note.url) qa/run.sh 1 smoke -g " F2 " (없으면 F2 는 「F1 을 따름」으로 건너뜀)
// 노트 주소는 실행 폴더에 둡니다 — runs/ 에 하나를 두면 동선 1 이 실패한 실행이나 옆 실행의 노트로 동선 2 가 돕니다.
const NOTE_FILE = `${RUN}/note.url`;
const stamp = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).slice(5, 19);
const dock = (p: import("@playwright/test").Page) => p.getByLabel("녹음 제어");
const topBar = (p: import("@playwright/test").Page) => p.locator('[data-slot="note-top-bar"]').first();

test("F1 대표 동선 1 — 프로젝트·노트·참여자·녹음", async ({ a: page }) => {
  await step("F1.1 프로젝트 생성", async () => {
    await page.goto(`/w/${WS}`);
    await page.getByRole("button", { name: /^(첫 프로젝트 만들기|새 프로젝트)$/ }).first().click();
    await page.getByLabel("프로젝트 이름").fill(`QA ${stamp}`);
    // 아직 읽는 곳이 없습니다. 4단계 F2.6 이 모듈 변수 stamp 대신 읽습니다 — soft 실패 하나로도 worker 가 다시 떠 stamp 가 바뀝니다.
    writeFileSync(`${RUN}/note.project`, `QA ${stamp}`);
    await page.getByRole("dialog").getByRole("button", { name: /만들기/ }).click();
    // 생성 토스트도 role=dialog 라 대화상자로 판정하지 않습니다.
    await expect(page.getByLabel("프로젝트 이름")).toBeHidden();
    await page.getByRole("navigation", { name: "워크스페이스" }).getByRole("button", { name: `QA ${stamp}`, exact: true }).click();
    await snap(page, "프로젝트");
  });

  await step("F1.2 노트 생성", async () => {
    await page.getByRole("button", { name: /^(새 노트|새 회의 만들기)$/ }).first().click();
    await page.getByLabel("회의 이름").fill(`QA 회의 ${stamp}`);
    await page.getByRole("dialog").getByRole("button", { name: /만들기/ }).click();
    await expect(topBar(page).getByText("시작 전", { exact: true })).toBeVisible({ timeout: 30_000 });
    writeFileSync(NOTE_FILE, new URL(page.url()).pathname);
    note("note", { url: page.url() });
    await snap(page, "노트");
  });

  await step("F1.3 참여자 추가·수정", async () => {
    await page.getByRole("tab", { name: "정보" }).click();
    // 여러 명을 고르는 콤보박스라 같은 항목을 다시 누르면 빠집니다 — 추가 → 빼기 → 다시 추가로 수정까지 밟습니다.
    const toggleB = async () => {
      await page.getByRole("combobox", { name: "참여자 선택" }).click();
      await page.getByLabel("이름이나 이메일로 참여자 검색").fill("이서연");
      await page.getByRole("option", { name: /이서연/ }).click();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "변경 저장" }).click();
      await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
    };
    await toggleB();
    await expect(page.getByText(/참석자 2명/)).toBeVisible();
    await snap(page, "참여자-추가");
    await toggleB();
    await expect(page.getByText(/참석자 1명/)).toBeVisible();
    await toggleB();
    await expect(page.getByText(/참석자 2명/)).toBeVisible();
    await snap(page, "참여자-수정");
  });

  // 가짜 마이크는 멈췄다 다시 켜면 wav 를 처음부터 다시 틉니다(2026-09-23 확인 — 앞 7줄만 두 번 전사되고 뒤 6줄은 0번).
  // 그래서 원고 전체(111.6초)를 한 번에 흘린 뒤에 중지·재개를 봅니다. 재개 뒤 10초는 첫 줄이 다시 들어와도 판정에 무해합니다.
  await step("F1.4 녹음 시작 — 원고 전체를 한 번 흘린다", async () => {
    await dock(page).getByRole("button", { name: "회의 시작" }).click();
    await expect(topBar(page).getByText("기록 중", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tab", { name: "스크립트" }).click().catch(() => {});
    await page.waitForTimeout(115_000);
    await snap(page, "녹음중");
  });

  await step("F1.5 중지", async () => {
    await dock(page).getByRole("button", { name: "중지" }).click();
    await expect(topBar(page).getByText("중지됨", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(5_000);
    await snap(page, "중지됨");
  });

  await step("F1.6 재개", async () => {
    await dock(page).getByRole("button", { name: "재개" }).click();
    await expect(topBar(page).getByText("기록 중", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(10_000);
    await snap(page, "재개후");
  });

  await step("F1.7 종료 — 응답 원문과 직후 GET 을 남깁니다", async () => {
    const endResp = page.waitForResponse((r) => r.request().method() === "POST" && /\/v1\/.*(end|meeting)/.test(r.url()), { timeout: 30_000 });
    await page.getByRole("group", { name: "회의 상태 및 제어" }).getByRole("button", { name: "회의 종료" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "회의 종료" }).click();
    const r = await endResp;
    writeFileSync(`${RUN}/end-post.json`, JSON.stringify({ url: r.url(), status: r.status(), body: await r.json().catch(() => null) }, null, 2));
    await expect(topBar(page).getByText("종료됨", { exact: true })).toBeVisible({ timeout: 60_000 });
    const noteId = new URL(page.url()).pathname.split("/").pop();
    const g = await page.request.get(`/v1/notes/${noteId}`);
    writeFileSync(`${RUN}/end-get.json`, JSON.stringify({ status: g.status(), body: await g.json().catch(() => null) }, null, 2));
    await snap(page, "종료됨");
    // 동선 2 가 기다리는 신호 — 노트가 있고 회의가 끝났다. 파일이 아니라 events 줄이라 worker 가 다시 떠도 읽힙니다.
    note("note.ready", { url: page.url() });
  });

  await step("F1.8 종료한 그 화면에 화자 분리 결과가 스스로 들어오는가", async () => {
    // 이 페이지는 회의 중에 연 노트 소켓이 래치로 살아 있습니다(60초 catch-up). 새로 연 화면은 동선 2 가 봅니다.
    await page.getByRole("tab", { name: "스크립트" }).click();
    const speakers = page.getByRole("tabpanel", { name: "스크립트" }).getByRole("combobox", { name: /화자 지정/ });
    const live = await speakers.first().waitFor({ timeout: 4 * 60_000 }).then(() => true, () => false);
    note("speakers-live-same-page", { live });
    expect.soft(live, "회의를 끝낸 화면에도 화자 분리 결과가 들어오지 않았습니다").toBe(true);
    await snap(page, "종료화면-화자");
  });
});

test("F2 대표 동선 2 — 분석 이후", async ({ a: page }) => {
  // F1 이 회의를 끝내지 못했으면 실패가 아니라 건너뜀입니다 — 원인 하나가 「둘 깨짐」으로 세어지지 않게. describe.serial 은 F1.8 soft 하나로 F2 를 버립니다.
  const ready = existsSync(`${RUN}/events.jsonl`) && readFileSync(`${RUN}/events.jsonl`, "utf8").includes('"kind":"note.ready"');
  test.skip(!ready && !process.env.QA_NOTE_URL, "F1 을 따름 — F1 이 노트를 못 만듦");
  const path = process.env.QA_NOTE_URL || readFileSync(NOTE_FILE, "utf8").trim();
  const view = (tab: string) => page.goto(`${path}?view=full&tab=${tab}`);

  await step("F2.1 화자 분리 결과", async () => {
    // 탭 클릭은 hydrate 전에 들어가면 먹지 않습니다 — 주소로 탭을 엽니다.
    await view("transcript");
    // 종료 뒤 스크립트는 log 가 아니라 탭 패널 안 article 이고, 화자가 붙으면 줄마다 「화자 X 화자 지정」 콤보박스가 섭니다.
    const speakers = page.getByRole("tabpanel", { name: "스크립트" }).getByRole("combobox", { name: /화자 지정/ });
    // 열어 둔 화면에 화자 결과가 스스로 들어오는지 3분 봅니다. 안 오면 새로고침해서 결과만 확인하고 그 사실을 남깁니다.
    const live = await speakers.first().waitFor({ timeout: 3 * 60_000 }).then(() => true, () => false);
    note("speakers-live", { live });
    expect.soft(live, "종료 뒤 새로 연 화면에 화자 분리 결과가 들어오지 않았습니다(새로고침 필요)").toBe(true);
    if (!live) {
      await view("transcript");
      await expect(speakers.first()).toBeVisible({ timeout: 5 * 60_000 });
    }
    const labels = [...new Set(await speakers.allInnerTexts())];
    note("speakers", { labels });
    // 목소리 둘(유나·리드)을 넣었으니 둘이어야 맞습니다. 업체 판단이라 멈추지 않고 기록만.
    expect.soft(labels.length, `[업체] 화자 ${labels.join(",")}`).toBeGreaterThanOrEqual(2);
    await snap(page, "화자분리");
  });

  await step("F2.2 화자 지정 — 두 화자에 참여자를 붙인다", async () => {
    // 사람이 하는 순서 그대로: 줄의 「화자 X 화자 지정」을 열고 참여자를 고른다. 기본 범위는 그 화자의 모든 발화다.
    const panel = page.getByRole("tabpanel", { name: "스크립트" });
    const unnamed = panel.getByRole("combobox", { name: /^화자 \S+ 화자 지정$/ });
    const assigned: string[] = [];
    // 첫 화자는 여자 목소리(Yuna)라 이서연, 둘째(Reed)가 박지훈 — 대본이 「지훈 님」·「서연 님」으로 부릅니다.
    for (const name of ["이서연", "박지훈"]) {
      if ((await unnamed.count()) === 0) break;
      const before = await unnamed.count();
      await unnamed.first().click();
      await page.getByRole("option", { name: new RegExp(name) }).click();
      // 개별 지정이 남은 화자면 확인을 묻는다 — 새 노트라 보통 안 뜨지만 뜨면 누른다.
      const confirm = page.getByRole("button", { name: "모든 발화에 적용" });
      if (await confirm.isVisible().catch(() => false)) await confirm.click();
      await expect.poll(() => unnamed.count(), { timeout: 15_000 }).toBeLessThan(before);
      await expect(panel.getByRole("combobox", { name: `${name} 화자 지정` }).first()).toBeVisible();
      assigned.push(name);
    }
    note("speakers-assigned", { assigned, left: await unnamed.count() });
    expect.soft(assigned.length, "[업체] 화자 둘에 참여자를 붙이지 못했습니다").toBe(2);
    await snap(page, "화자지정");
  });

  // 같은 노트로 다시 돌리면 이미 확정돼 있습니다 — 그땐 수정·검토 완료를 건너뜁니다.
  let reviewed = false;
  await step("F2.3 분석 → 요약 검토 화면", async () => {
    await view("summary");
    const state = page.getByText(/^(검토 중|확정됨)$/).first();
    // 분석은 화자 분리 뒤 자동으로 요청돼야 합니다. 3분을 넘겨 「분석 요청」 버튼이 떠 있으면 자동 계기가 빠진 것 — 남기고 손으로 요청해 뒤를 계속 봅니다.
    const auto = await state.waitFor({ timeout: 3 * 60_000 }).then(() => true, () => false);
    if (!auto) {
      const manual = page.getByRole("button", { name: "분석 요청" });
      const stuck = await manual.isVisible().catch(() => false);
      note("analysis-auto-request", { missing: stuck });
      expect.soft(!stuck, "화자 분리가 끝났는데 분석이 자동으로 요청되지 않았습니다").toBe(true);
      await snap(page, "분석-대기");
      if (stuck) await manual.click();
    }
    await expect(state).toBeVisible({ timeout: 10 * 60_000 });
    reviewed = (await state.innerText()) === "확정됨";
    // 개요가 비면 SUMMARY 영역이 실패한 것입니다(INVALID_OUTPUT 등). 화면은 계속 쓸 수 있어 기록만.
    const failed = await page.getByText("요약을 만들지 못했습니다").isVisible();
    note("summary", { reviewed, overviewFailed: failed });
    expect.soft(failed, "[업체] 개요(SUMMARY 영역)가 만들어지지 않았습니다").toBe(false);
    await snap(page, "요약-검토중");
  });

  if (!reviewed) await step("F2.4 요약 수정", async () => {
    await page.locator("[data-item-id]").first().getByRole("button").first().click();
    await page.getByRole("button", { name: "수정", exact: true }).click();
    const box = page.getByRole("textbox", { name: "항목 내용" });
    await box.fill(`${await box.inputValue()} (QA 수정)`);
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText("(QA 수정)").first()).toBeVisible();
    await snap(page, "요약-수정");
  });

  if (!reviewed) await step("F2.5 검토 완료", async () => {
    await page.getByRole("button", { name: "검토 완료" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "검토 완료" }).click();
    await expect(page.getByText("확정됨", { exact: true })).toBeVisible({ timeout: 30_000 });
    await snap(page, "검토완료");
  });

  await step("F2.6 할 일 확인·수정", async () => {
    const back = page.url();
    await page.goto(`/w/${WS}/tasks`);
    await page.waitForLoadState("networkidle");
    await snap(page, "할일-목록");
    // 「할 일 상태」는 목록 필터입니다. 행의 상태는 시트에서 바꿉니다.
    await page.getByRole("radiogroup", { name: "할 일 상태" }).getByRole("radio", { name: /^진행 중/ }).click();
    const done = page.getByRole("button", { name: / 완료로 표시$/ });
    note("tasks", { open: await done.count(), items: (await done.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).map((l) => l?.replace(/ 완료로 표시$/, "")) });
    if (real("llm", "가짜 모델은 할 일을 만들지 않습니다(L-149)")) {
      const content = (await done.first().getAttribute("aria-label"))!.replace(/ 완료로 표시$/, "");
      await page.getByRole("button", { name: content, exact: true }).click();
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("button", { name: "수정", exact: true }).click();
      await sheet.getByLabel("내용").fill(`${content} (QA 수정)`);
      await sheet.getByRole("button", { name: "저장", exact: true }).click();
      await expect(sheet.getByText(`${content} (QA 수정)`).first()).toBeVisible();
      await sheet.getByRole("button", { name: "완료로 표시" }).click();
      await expect(sheet.getByRole("button", { name: "다시 열기" })).toBeVisible();
      await sheet.getByRole("button", { name: "다시 열기" }).click();
      await expect(sheet.getByRole("button", { name: "완료로 표시" })).toBeVisible();
      await snap(page, "할일-수정");
    }
    await page.goto(back);
  });

  // 🔴 fill() 을 쓰지 않습니다 — contenteditable 을 통째로 바꿔 미리 붙은 회의록 칩까지 지웁니다(첫 질문도 noteIds=[] 로 나갔습니다).
  //    칩 뒤에 이어 치고, 서버로 실제로 간 범위(noteIds)를 요청 본문에서 잡아 남깁니다.
  let lastScope: { noteIds: string[] | null; chips: number; message: string | null } = { noteIds: null, chips: 0, message: null };
  const ask = async (q: string) => {
    const before = await page.getByTestId("assistant-message").count();
    const box = page.getByLabel("메시지");
    await expect.soft(box.locator('[data-scope-chip="note"]'), `[입력] 보내기 전 회의록 칩 — 「${q}」`).toHaveCount(1, { timeout: 10_000 });
    const chips = await box.locator('[data-scope-chip="note"]').count();
    // 🔴 click()+End 로는 캐럿이 칩(contenteditable=false) 쪽에 걸려 글자가 안 들어갔습니다 — 칩만 보내고 통과로 읽혔습니다(run 20260923T133810Z).
    //    캐럿을 편집기 맨 끝에 직접 두고 치고, 편집기와 요청 본문 둘 다에 질문이 들어갔는지 봅니다.
    await box.evaluate((el) => {
      (el as HTMLElement).focus();
      const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
      const sel = getSelection()!; sel.removeAllRanges(); sel.addRange(r);
    });
    await page.keyboard.type(q);
    await expect(box, "편집기에 질문이 들어갔나").toContainText(q);
    const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"noteIds"'), { timeout: 30_000 });
    await page.getByRole("button", { name: "보내기", exact: true }).click();
    const body = await sent.then((r) => r.postDataJSON(), () => null);
    expect(String(body?.message ?? ""), "요청 본문 message 에 질문이 있나").toContain(q);
    await expect(page.getByTestId("assistant-message")).toHaveCount(before + 1, { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "보내기", exact: true })).toBeVisible({ timeout: 3 * 60_000 });
    const a = await page.getByTestId("assistant-message").last().innerText();
    lastScope = { noteIds: body?.noteIds ?? null, chips, message: body?.message ?? null };
    note("chat", { q, a: a.slice(0, 800), chips, message: body?.message ?? null, noteIds: body?.noteIds ?? null, projectIds: body?.projectIds ?? null });
    return a;
  };

  await step("F2.7 에이전트 채팅 — 질의·연속 질의·새 대화", async () => {
    await page.getByRole("tab", { name: "내 에이전트" }).click();
    await ask("방금 끝난 QA 회의에서 정해진 할 일을 담당자와 함께 알려줘");
    await ask("그중 가장 급한 건 뭐야?");
    await snap(page, "채팅-연속질의");
    await page.getByRole("button", { name: "새 대화" }).click();
    await ask("출시 공지 초안은 누가 언제까지 쓰기로 했어?");
    await snap(page, "채팅-새대화");
  });

  // 화자 지정(이서연·박지훈)이 노트 문맥까지 가는가. 할 일 줄의 「담당 박지훈」, 전사 줄의 「이서연: …」를 모델이 받으면
  // 이름으로 답합니다. 못 받으면 「확인되지 않습니다」·「발화자 A」로 답합니다(server #259 · ai #175 전).
  await step("F2.8 에이전트 채팅 — 담당자를 참여자 이름으로 답하는가", async () => {
    await expect(page.getByText(/현재 회의 범위/).first()).toBeVisible();
    await page.getByRole("button", { name: "새 대화" }).click();
    const q = "누가 무슨 할 일을 맡았어? 담당자 이름으로 알려줘";
    const a = await ask(q);
    const names = ["박지훈", "이서연"].filter((n) => a.includes(n));
    const bad = ["확인되지 않", "발화자"].filter((w) => a.includes(w));
    const verdict = names.length && !bad.length ? "pass" : "fail";
    note("chat-assignee", { q, a: a.slice(0, 1500), names, bad, verdict, ...lastScope });
    if (real("llm", "가짜 모델은 스키마 최소값으로 답합니다(L-149)")) expect.soft(verdict, `[업체] 채팅 답에 담당자 이름이 없습니다 — 이름 ${names.join(",") || "없음"} · 금지어 ${bad.join(",") || "없음"}`).toBe("pass");
    await snap(page, "채팅-담당자");
  });
});
