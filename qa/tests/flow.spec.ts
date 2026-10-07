import { test, expect, events, snap, note, step, waited, watch, WAIT, RUN, WS } from "./kit";
import { resumeProblems, endedBeforeReopen, reopenState, historyProblems, type Resume } from "./resume";
import { liveProblems, reviewProblems, summaryProblems, summaryState, summaryTextProblems, timelineCount, type ConceptSummary, type MeetingSummary, type Proposal, type ReviewItem } from "./analysis";
import { dock, endMeeting, stamp as now, topBar } from "./meeting";
import type { Page } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

// 대표 동선. 앞 절반(녹음까지)과 뒤 절반(분석 이후)을 나눕니다 — 분석을 기다리는 동안 앞을 다시 돌 필요가 없게.
// 뒤만 돌리기: QA_NOTE_URL=$(cat qa/runs/<ID>/note.url) qa/run.sh 1 smoke -g " F2 " (없으면 F2 는 「F1 을 따름」으로 건너뜀)
// 노트 주소는 실행 폴더에 둡니다 — runs/ 에 하나를 두면 동선 1 이 실패한 실행이나 옆 실행의 노트로 동선 2 가 돕니다.
const NOTE_FILE = `${RUN}/note.url`;
const stamp = now();
const PEOPLE = ["박지훈", "이서연", "김민수"];
/** F2·F3·F4 가 쓸 F1 의 노트. F1 이 회의를 끝내지 못했으면(note.ready 없음) 실패가 아니라 「F1 을 따름」으로 건너뜁니다 — 원인 하나가 여럿으로 세어지지 않게. */
function f1Note() {
  const ready = events().some((e) => e.kind === "note.ready");
  test.skip(!ready && !process.env.QA_NOTE_URL, "F1 을 따름 — F1 이 노트를 못 만듦");
  return process.env.QA_NOTE_URL || readFileSync(NOTE_FILE, "utf8").trim();
}
// F2.5 가 검토 완료 직후 띄운 개념 요약 시계. F5 가 이어 받습니다 — F2 가 실패해 worker 가 다시 떴으면 비고, F5 가 새로 잽니다.
let projectClock: ReturnType<typeof summaryClock> | null = null;

test("F1 대표 동선 1 — 프로젝트·노트·참여자·녹음", async ({ a: page }) => {
  await step("F1.1 새 프로젝트를 만들고 사이드바에서 연다", async () => {
    await page.goto(`/w/${WS}`);
    await page.getByRole("button", { name: /^(첫 프로젝트 만들기|새 프로젝트)$/ }).first().click();
    await page.getByLabel("프로젝트 이름").fill(`QA ${stamp}`);
    // F2.6 이 모듈 변수 stamp 대신 읽습니다 — soft 실패 하나로도 worker 가 다시 떠 stamp 가 바뀝니다.
    writeFileSync(`${RUN}/note.project`, `QA ${stamp}`);
    await page.getByRole("dialog").getByRole("button", { name: /만들기/ }).click();
    // 생성 토스트도 role=dialog 라 대화상자로 판정하지 않습니다.
    await expect(page.getByLabel("프로젝트 이름")).toBeHidden();
    await page.getByRole("navigation", { name: "워크스페이스" }).getByRole("button", { name: `QA ${stamp}`, exact: true }).click();
    await snap(page, "프로젝트");
  });

  await step("F1.2 프로젝트에 새 회의 노트를 만든다 — 「시작 전」", async () => {
    await page.getByRole("button", { name: /^(새 노트|새 회의 만들기)$/ }).first().click();
    await page.getByLabel("회의 이름").fill(`QA 회의 ${stamp}`);
    await page.getByRole("dialog").getByRole("button", { name: /만들기/ }).click();
    await expect(topBar(page).getByText("시작 전", { exact: true })).toBeVisible({ timeout: WAIT.state });
    writeFileSync(NOTE_FILE, new URL(page.url()).pathname);
    note("note", { url: page.url() });
    await snap(page, "노트");
  });

  await step("F1.3 정보 탭에서 참여자 이서연을 넣고 빼며 저장하고, 김민수를 더한다", async () => {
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
    // 원고의 셋째 목소리(Rocko). F2.2 가 셋째 화자에 붙입니다.
    await page.getByRole("combobox", { name: "참여자 선택" }).click();
    await page.getByLabel("이름이나 이메일로 참여자 검색").fill("김민수");
    await page.getByRole("option", { name: /김민수/ }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "변경 저장" }).click();
    await expect(page.getByText(/참석자 3명/)).toBeVisible();
    await snap(page, "참여자-수정");
  });

  // 브라우저 마이크(파일 재생)는 멈췄다 다시 켜면 wav 를 처음부터 다시 틉니다(2026-09-23 확인 — 앞 7줄만 두 번 전사되고 뒤 6줄은 0번).
  // 그래서 원고 전체(111.6초)를 한 번에 흘린 뒤에 중지·재개를 봅니다. 재개 뒤 10초는 첫 줄이 다시 들어와도 판정에 무해합니다.
  // 녹음이 도는 사이 같은 노트를 두 번째 탭으로 늦게 열어, 거기에도 새 전사 줄이 오는지 봅니다(pub/sub 을 늦게 구독한 쪽). 판정은 F1.9.
  let late: Promise<{ n0: number; n1: number; ok: boolean } | { error: string }> = Promise.resolve({ error: "녹음이 시작되지 않음" });
  let live: Promise<unknown> = Promise.resolve();
  await step("F1.4 녹음 시작 — 원고 전체를 한 번 흘린다", async () => {
    await dock(page).getByRole("button", { name: "회의 시작" }).click();
    await expect(topBar(page).getByText("기록 중", { exact: true })).toBeVisible({ timeout: WAIT.state });
    // web 21661ca 부터 시작을 누르면 스크립트 탭으로 옮깁니다. 옛 web 을 위해 눌러 둡니다.
    await page.getByRole("tab", { name: "스크립트" }).click().catch(() => {});
    late = lateSubscriber(page);
    live = liveClock(page, Date.now());
    const panel = page.getByRole("tabpanel", { name: "스크립트" });
    // 원고 마지막 줄(「회의 마치겠습니다」)이 스크립트에 보일 때까지. 공백·문장부호를 빼고 봅니다.
    const heard = () => panel.innerText().then((t) => t.replace(/[\s\p{P}]/gu, "").includes("회의마치겠습니다"), () => false);
    const ok = await waited("record", (ms) => expect.poll(heard, { timeout: ms, intervals: [2_000] }).toBe(true));
    expect.soft(ok, `[업체] 원고 마지막 어절이 ${WAIT.record / 1000}초 안에 전사되지 않았습니다`).toBe(true);
    await snap(page, "녹음중");
  });

  await step("F1.9 늦게 연 두 번째 탭에도 전사 줄이 이어 들어오는가", async () => {
    const r = await late;
    note("late-sub", r);
    expect("ok" in r && r.ok, `늦게 연 두 번째 탭에 새 전사 줄이 들어오지 않았습니다 — ${JSON.stringify(r)}`).toBe(true);
  });

  await step("F1.5 녹음을 중지한다 — 「중지됨」", async () => {
    await dock(page).getByRole("button", { name: "중지" }).click();
    await expect(topBar(page).getByText("중지됨", { exact: true })).toBeVisible({ timeout: WAIT.state });
    await page.waitForTimeout(5_000);
    await snap(page, "중지됨");
  });

  await step("F1.6 녹음을 재개해 10초 더 녹음한다 — 「기록 중」", async () => {
    await dock(page).getByRole("button", { name: "재개" }).click();
    await expect(topBar(page).getByText("기록 중", { exact: true })).toBeVisible({ timeout: WAIT.state });
    await page.waitForTimeout(10_000);
    await snap(page, "재개후");
  });

  await step("F1.7 다시 중지하고 회의를 종료한다 — 종료 응답과 직후 조회를 남김", async () => {
    // APP-694: 기록 중엔 종료가 잠깁니다(409 MEETING_RECORDING). 녹음자가 중지한 뒤에 끝냅니다.
    await dock(page).getByRole("button", { name: "중지" }).click();
    await endMeeting(page, "end");
    await expect(topBar(page).getByText("종료됨", { exact: true })).toBeVisible({ timeout: 60_000 });
    await snap(page, "종료됨");
    // 동선 2 가 기다리는 신호 — 노트가 있고 회의가 끝났다. 파일이 아니라 events 줄이라 worker 가 다시 떠도 읽힙니다.
    note("note.ready", { url: page.url() });
  });

  await step("F1.8 종료한 그 화면에 화자 분리 결과가 스스로 들어오는가", async () => {
    // 이 페이지는 회의 중에 연 노트 소켓이 래치로 살아 있습니다(60초 catch-up). 새로 연 화면은 동선 2 가 봅니다.
    await page.getByRole("tab", { name: "스크립트" }).click();
    const speakers = page.getByRole("tabpanel", { name: "스크립트" }).getByRole("combobox", { name: /화자 지정/ });
    const live = await waited("speakersSame", (ms) => speakers.first().waitFor({ timeout: ms }));
    note("speakers-live-same-page", { live });
    expect.soft(live, "회의를 끝낸 화면에도 화자 분리 결과가 들어오지 않았습니다").toBe(true);
    await snap(page, "종료화면-화자");
  });

  // 실시간 정리: 녹음 중 ai 가 끝난 발화를 읽어 후보(결정·할 일·질문)를 세우고 server 가 원장·WS 로 내보냅니다. 진짜 LLM·진짜 타이밍이라 랩에서만 봅니다.
  // 판정은 원장(GET …/proposals)이고, 화면에서는 「타임라인」 탭의 「전체 N」이 원장과 같은지만 봅니다.
  await step("F1.10 녹음 중 실시간 정리 후보가 서고, 같은 내용이 두 번 열리지 않았고, 타임라인 탭에 보인다", async () => {
    await live;
    const noteId = new URL(page.url()).pathname.split("/").pop();
    const ps: Proposal[] = (await (await page.request.get(`/v1/notes/${noteId}/proposals`)).json())?.data?.proposals ?? [];
    const problems = liveProblems(ps);
    note("live", { count: ps.length, open: ps.filter((p) => p.status === "OPEN").length,
      kinds: ps.reduce<Record<string, number>>((m, p) => ({ ...m, [p.kind]: (m[p.kind] ?? 0) + 1 }), {}), problems });
    expect(ps.length, "녹음 중 실시간 정리 후보가 하나도 없습니다").toBeGreaterThan(0);
    expect.soft(problems, "[업체] 실시간 정리").toEqual([]);
    await page.getByRole("tab", { name: /^타임라인/ }).click();
    // 「전체」는 안건(AGENDA)을 머리로만 쓰고 세지 않습니다(web lib/notes/proposals/timeline.ts selectTimeline).
    const items = timelineCount(ps);
    await expect.soft(page.getByRole("button", { name: /^전체 \d+$/ }), "타임라인 「전체」 수 = 원장 후보 수(안건 뺌)").toHaveAccessibleName(`전체 ${items}`, { timeout: WAIT.state });
    await snap(page, "타임라인");
  });
});

test("F2 대표 동선 2 — 분석 이후", async ({ a: page }) => {
  // describe.serial 은 F1.8 soft 하나로 F2 를 버려서 쓰지 않습니다.
  const path = f1Note();
  const view = (tab: string) => page.goto(`${path}?view=full&tab=${tab}`);
  const noteId = path.split("/").pop()!;
  // 화면 대기(F2.3)와 따로 흐름 API 를 3초마다 봐서 회의 종료 → 분석 끝 시각을 잡습니다. F2.1·F2.2 를 도는 사이 끝나도 잡힙니다.
  void analysisClock(page, noteId);

  await step("F2.1 종료 뒤 스크립트에 화자 분리 결과(화자 칸)가 들어온다", async () => {
    // 탭 클릭은 hydrate 전에 들어가면 먹지 않습니다 — 주소로 탭을 엽니다.
    await view("transcript");
    // 종료 뒤 스크립트는 log 가 아니라 탭 패널 안 article 이고, 화자가 붙으면 줄마다 「화자 X 화자 지정」 콤보박스가 섭니다.
    const speakers = page.getByRole("tabpanel", { name: "스크립트" }).getByRole("combobox", { name: /화자 지정/ });
    // 열어 둔 화면에 화자 결과가 스스로 들어오는지 봅니다. 안 오면 새로고침해서 결과만 확인하고 그 사실을 남깁니다.
    const live = await waited("speakersNew", (ms) => speakers.first().waitFor({ timeout: ms }));
    note("speakers-live", { live });
    expect.soft(live, "종료 뒤 새로 연 화면에 화자 분리 결과가 들어오지 않았습니다(새로고침 필요)").toBe(true);
    if (!live) {
      await view("transcript");
      expect(await waited("speakersReload", (ms) => speakers.first().waitFor({ timeout: ms })), "새로고침 뒤에도 화자 분리 결과가 없습니다").toBe(true);
    }
    const labels = [...new Set(await speakers.allInnerTexts())];
    note("speakers", { labels });
    // 원고는 목소리 셋(유나·리드·로코)입니다. 여기선 갈렸는지(둘 이상)만 보고, 줄마다 맞았는지는 전사 대조가 봅니다. 업체 판단이라 기록만.
    expect.soft(labels.length, `[업체] 화자 ${labels.join(",")}`).toBeGreaterThanOrEqual(2);
    await snap(page, "화자분리");
  });

  await step("F2.2 화자 지정 — 세 화자에 참여자를 붙인다", async () => {
    // 사람이 하는 순서 그대로: 줄의 「화자 X 화자 지정」을 열고 참여자를 고른다. 기본 범위는 그 화자의 모든 발화다.
    const panel = page.getByRole("tabpanel", { name: "스크립트" });
    const unnamed = panel.getByRole("combobox", { name: /^화자 \S+ 화자 지정$/ });
    const assigned: string[] = [];
    // 처음 말하는 순서대로 Yuna(여자)=이서연, Reed=박지훈, Rocko=김민수 — 대본이 「서연 님」「지훈 님」「민수 님」으로 부릅니다.
    for (const name of ["이서연", "박지훈", "김민수"]) {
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
    expect.soft(assigned.length, "[업체] 화자 셋에 참여자를 붙이지 못했습니다").toBe(3);
    await snap(page, "화자지정");
  });

  // 같은 노트로 다시 돌리면 이미 확정돼 있습니다 — 그땐 수정·검토 완료를 건너뜁니다.
  let reviewed = false;
  await step("F2.3 분석이 끝나 요약 탭이 「검토 중」이 된다 (안 오면 분석 요청)", async () => {
    await view("summary");
    const state = page.getByText(/^(검토 중|확정됨)$/).first();
    // 분석은 화자 분리 뒤 자동으로 요청돼야 합니다. 3분을 넘겨 「분석 요청」 버튼이 떠 있으면 자동 계기가 빠진 것 — 남기고 손으로 요청해 뒤를 계속 봅니다.
    const auto = await waited("analysis", (ms) => state.waitFor({ timeout: ms }));
    if (!auto) {
      const manual = page.getByRole("button", { name: "분석 요청" });
      const stuck = await manual.isVisible().catch(() => false);
      note("analysis-auto-request", { missing: stuck });
      expect.soft(!stuck, "화자 분리가 끝났는데 분석이 자동으로 요청되지 않았습니다").toBe(true);
      await snap(page, "분석-대기");
      if (stuck) await manual.click();
    }
    expect(await waited("analysisDone", (ms) => state.waitFor({ timeout: ms })), "분석이 끝나지 않았습니다").toBe(true);
    reviewed = (await state.innerText()) === "확정됨";
    // 개요가 비면 SUMMARY 영역이 실패한 것입니다(INVALID_OUTPUT 등). 화면은 계속 쓸 수 있어 기록만.
    const failed = await page.getByText("요약을 만들지 못했습니다").isVisible();
    note("summary", { reviewed, overviewFailed: failed });
    expect.soft(failed, "[업체] 개요(SUMMARY 영역)가 만들어지지 않았습니다").toBe(false);
    await snap(page, "요약-검토중");
  });

  await step("F2.9 검토본에 결정·할 일·이슈 · 질문이 있고, 할 일 담당이 참여자 이름이며, 요약 탭에 오류 알림이 없다", async () => {
    const r = await page.request.get(`/v1/notes/${noteId}/meeting-review`);
    expect(r.status(), "검토본 조회").toBe(200);
    const items: ReviewItem[] = (await r.json()).data.items;
    const kinds = items.filter((i) => i.included).reduce<Record<string, number>>((m, i) => ({ ...m, [i.kind]: (m[i.kind] ?? 0) + 1 }), {});
    const problems = reviewProblems(items, PEOPLE);
    note("review", { kinds, problems, assignees: items.filter((i) => i.kind === "ACTION_ITEM").map((i) => i.assignee?.name ?? i.assignee?.label ?? null) });
    expect(Object.keys(kinds).length, "검토본에 포함된 항목이 없습니다").toBeGreaterThan(0);
    expect.soft(problems, "[업체] 검토본").toEqual([]);
    for (const name of ["결정", "할 일"])
      await expect.soft(page.getByRole("region", { name, exact: true }).locator("[data-item-id]").first(), `요약 탭의 「${name}」 줄`).toBeVisible();
    await expect.soft(page.getByRole("alert").filter({ hasText: /\S/ }), "요약 탭의 오류 알림").toHaveCount(0);
    await snap(page, "검토본");
  });

  await step("F2.10 요약 탭 맨 위 요약 문장이 있고 회의 낱말(출시·결제·알림)을 담는다", async () => {
    const r = await page.request.get(`/v1/notes/${noteId}/meeting-review/summary`);
    expect(r.status(), "요약 조회").toBe(200);
    const s: MeetingSummary = (await r.json()).data;
    const problems = summaryTextProblems(s, ["출시", "결제", "알림"]);
    note("meeting-summary", { status: s.status, text: s.lead.map((l) => l.text).join(" ").slice(0, 600), problems });
    expect(s.status, "요약 상태").toBe("SUCCEEDED");
    expect.soft(problems, "[업체] 요약").toEqual([]);
    await expect.soft(page.getByRole("region", { name: "요약", exact: true }).first(), "요약 탭의 「요약」 문단").toContainText(s.lead[0]?.text.slice(0, 15) ?? "(없음)");
  });

  if (!reviewed) await step("F2.4 요약 첫 항목을 고쳐 저장한다 — 「(QA 수정)」", async () => {
    await page.locator("[data-item-id]").first().getByRole("button").first().click();
    await page.getByRole("button", { name: "수정", exact: true }).click();
    const box = page.getByRole("textbox", { name: "항목 내용" });
    await box.fill(`${await box.inputValue()} (QA 수정)`);
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText("(QA 수정)").first()).toBeVisible();
    await snap(page, "요약-수정");
  });

  if (!reviewed) await step("F2.5 요약 검토를 완료한다 — 「확정됨」", async () => {
    await page.getByRole("button", { name: "검토 완료", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "검토 완료" }).click();
    await expect(page.getByText("확정됨", { exact: true })).toBeVisible({ timeout: WAIT.state });
    const at = Date.now();
    const projectId = String((await (await page.request.get(`/v1/notes/${noteId}`)).json()).data.projectId);
    note("approved", { projectId, at: new Date(at).toISOString() });
    projectClock = summaryClock(projectId, at);
    await snap(page, "검토완료");
  });

  await step("F2.6 할 일 목록에서 이 회의 할 일·담당자를 보고 하나를 고친다", async () => {
    const back = page.url();
    // 이번 회의의 프로젝트만 봅니다. 워크스페이스 전체의 첫 할 일은 앞 실행이 남긴 것일 수 있습니다(025638Z 거짓 통과).
    const project = await projectOf(page, path);
    await page.goto(`/w/${WS}/tasks`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("combobox", { name: "프로젝트" }).click();
    await page.getByRole("option", { name: project, exact: true }).click();
    await expect(page.getByRole("combobox", { name: "프로젝트" })).toContainText(project);
    // 「할 일 상태」는 목록 필터입니다. 행의 상태는 시트에서 바꿉니다.
    await page.getByRole("radiogroup", { name: "할 일 상태" }).getByRole("radio", { name: /^진행 중/ }).click();
    await snap(page, "할일-목록");
    const done = page.getByRole("button", { name: / 완료로 표시$/ });
    const items = (await done.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).map((l) => l!.replace(/ 완료로 표시$/, ""));
    // 담당 칸은 combobox 입니다(button 으로 세면 늘 0 — 20260925T152222Z 에서 드러남).
    const named = await page.getByRole("combobox", { name: /^담당 (박지훈|이서연|김민수) 바꾸기$/ }).count();
    const labeled = await page.getByRole("combobox", { name: /^담당 화자 \S+ 바꾸기$/ }).count();
    note("tasks", { project, open: items.length, items, named, labeled });
    expect(items.length, `이번 회의 프로젝트 「${project}」에 할 일이 없습니다`).toBeGreaterThan(0);
    expect(named, "이번 회의의 할 일에 참여자 이름(박지훈·이서연·김민수) 담당이 하나도 없습니다").toBeGreaterThan(0);
    expect.soft(labeled, `[업체] 담당이 화자 라벨(화자 A·B)로 남은 할 일 ${labeled}개`).toBe(0);
    // 20260926T070421Z: 중지→재개 직후 실시간 분석이 앞 제안을 못 알아보고 같은 할 일을 새 제안으로 다시 냄 — 한 회의에서 할 일 4쌍이 글자까지 같음.
    const twice = [...new Set(items.filter((c, i) => items.indexOf(c) !== i))];
    expect.soft(twice, `같은 회의에서 같은 할 일이 두 번 생김 ${twice.length}건`).toEqual([]);
    // 고칠 행을 고르는 것이지 단언이 아닙니다 — 같은 노트로 다시 돌면 이미 고친 행이 있습니다.
    const content = items.find((c) => !c.includes("(QA 수정)"));
    expect(content, "아직 (QA 수정) 이 아닌 할 일이 없습니다").toBeTruthy();
    await page.getByRole("button", { name: content!, exact: true }).first().click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "수정", exact: true }).click();
    await sheet.getByLabel("내용").fill(`${content} (QA 수정)`);
    const saved = page.waitForRequest((r) => r.method() !== "GET" && /\/tasks\/[^/?]+$/.test(r.url()));
    await sheet.getByRole("button", { name: "저장", exact: true }).click();
    const id = (await saved).url().split("/").pop();
    // check.sh 의 db-tasks 가 이 줄의 id 로 DB 에 (QA 수정) 이 들어갔는지 봅니다.
    note("tasks", { project, edited: { id, content } });
    await expect(sheet.getByText(`${content} (QA 수정)`).first()).toBeVisible();
    await sheet.getByRole("button", { name: "완료로 표시" }).click();
    await expect(sheet.getByRole("button", { name: "다시 열기" })).toBeVisible();
    await sheet.getByRole("button", { name: "다시 열기" }).click();
    await expect(sheet.getByRole("button", { name: "완료로 표시" })).toBeVisible();
    await snap(page, "할일-수정");
    await page.goto(back);
  });

  // 타임라인은 녹음 중 실시간 정리 원장 그대로입니다(revisionSource LIVE). 검토 완료가 원장을 지우거나 화면을 「불러오는 중」에 두면 안 됩니다.
  await step("F2.11 검토 완료 뒤 타임라인 탭이 원장과 같은 수를 보이고, 불러오는 중·오류·다시 맞추기 알림이 없다", async () => {
    const ps: Proposal[] = (await (await page.request.get(`/v1/notes/${noteId}/proposals`)).json())?.data?.proposals ?? [];
    await page.getByRole("tab", { name: /^타임라인/ }).click();
    const chip = page.getByRole("button", { name: /^전체 \d+$/ });
    await expect(chip, "타임라인 「전체 N」").toBeVisible({ timeout: WAIT.state });
    const shown = Number((await chip.getAttribute("aria-label") ?? (await chip.innerText())).replace(/\D+/g, ""));
    const kinds = ps.reduce<Record<string, number>>((m, p) => ({ ...m, [p.kind]: (m[p.kind] ?? 0) + 1 }), {});
    note("timeline", { ledger: ps.length, counted: timelineCount(ps), shown, kinds });
    expect(shown, "타임라인 「전체」 수 = 원장 후보 수(안건 뺌)").toBe(timelineCount(ps));
    await expect(page.getByLabel("타임라인을 불러오는 중"), "불러오는 중으로 남음").toHaveCount(0);
    await expect(page.getByText("타임라인을 불러오지 못했습니다"), "타임라인 오류").toHaveCount(0);
    await expect.soft(page.getByText("놓친 변경이 있어 타임라인을 다시 맞추는 중입니다"), "다시 맞추기 알림").toHaveCount(0);
    await snap(page, "타임라인-확정뒤");
  });

  // 질문 하나를 보내고 답을 읽어 판정합니다. 입력은 파일 아래 ask() — 칩을 지우지 않고 캐럿을 끝에 둡니다(qa/AGENTS.md 「채팅 입력」).
  let lastScope: { noteIds: string[] | null; chips: number; message: string | null } = { noteIds: null, chips: 0, message: null };
  const askRead = async (q: string) => {
    const before = await page.getByTestId("assistant-message").count();
    const { body, chips } = await ask(page, q, "soft");
    await expect(page.getByTestId("assistant-message")).toHaveCount(before + 1, { timeout: WAIT.chat });
    await expect(page.getByRole("button", { name: "보내기", exact: true })).toBeVisible({ timeout: WAIT.chat });
    const a = await page.getByTestId("assistant-message").last().innerText();
    // 오류 문구가 와도 통과하던 자리(web chat-thread 의 StreamNotice: role=alert 「응답을 만들지 못했습니다」).
    await expect.soft(page.getByRole("alert").filter({ hasText: "응답을 만들지 못했습니다" }), `채팅이 오류로 끝났습니다 — 「${q}」`).toHaveCount(0);
    expect.soft(a.trim().length, `채팅 답이 20자 미만 — 「${q}」: ${a.slice(0, 80)}`).toBeGreaterThanOrEqual(20);
    lastScope = { noteIds: body?.noteIds ?? null, chips, message: body?.message ?? null };
    note("chat", { q, a: a.slice(0, 800), chips, message: body?.message ?? null, noteIds: body?.noteIds ?? null, projectIds: body?.projectIds ?? null });
    return a;
  };

  await step("F2.7 에이전트에게 할 일을 묻고, 이어 묻고, 새 대화에서 또 묻는다", async () => {
    await agentTab(page);
    // 레일은 워크스페이스의 가장 최근 대화를 엽니다 — 앞 실행 F4 의 대화(답 2개)가 늦게 떠 답 수가 0→3 으로 뛰고 질문도 그 대화로 갔습니다(20260926T082827Z).
    await newChat(page);
    await expect(page.getByTestId("assistant-message")).toHaveCount(0);
    await askRead("방금 끝난 QA 회의에서 정해진 할 일을 담당자와 함께 알려줘");
    await askRead("그중 가장 급한 건 뭐야?");
    await snap(page, "채팅-연속질의");
    await page.getByRole("button", { name: "새 대화" }).click();
    await askRead("출시 공지 초안은 누가 언제까지 쓰기로 했어?");
    await snap(page, "채팅-새대화");
  });

  // 화자 지정(이서연·박지훈)이 노트 문맥까지 가는가. 할 일 줄의 「담당 박지훈」, 전사 줄의 「이서연: …」를 모델이 받으면
  // 이름으로 답합니다. 못 받으면 「확인되지 않습니다」·「발화자 A」로 답합니다(server #259 · ai #175 전).
  await step("F2.8 에이전트 채팅 — 담당자를 참여자 이름으로 답하는가", async () => {
    await expect(page.getByText(/현재 회의 범위/).first()).toBeVisible();
    await page.getByRole("button", { name: "새 대화" }).click();
    const q = "누가 무슨 할 일을 맡았어? 담당자 이름으로 알려줘";
    const a = await askRead(q);
    const names = ["박지훈", "이서연", "김민수"].filter((n) => a.includes(n));
    const bad = ["확인되지 않", "발화자"].filter((w) => a.includes(w));
    const verdict = names.length && !bad.length ? "pass" : "fail";
    note("chat-assignee", { q, a: a.slice(0, 1500), names, bad, verdict, ...lastScope });
    expect.soft(verdict, `[업체] 채팅 답에 담당자 이름이 없습니다 — 이름 ${names.join(",") || "없음"} · 금지어 ${bad.join(",") || "없음"}`).toBe("pass");
    await snap(page, "채팅-담당자");
  });
});

test("F5 프로젝트 분석 — 검토 완료 뒤 개념 요약이 이 회의를 담아 끝난다", async () => {
  const approved = events().findLast((e) => e.kind === "approved");
  test.skip(!approved, "F2 를 따름 — 이번 실행에 검토 완료(F2.5)가 없음");
  const r = await step("F5.1 검토 완료 뒤 개념 요약이 확정 판으로 끝난다 — 실패·요약 불가가 아님", async () => {
    const r = await (projectClock ?? summaryClock(approved!.projectId, Date.parse(approved!.at)));
    expect(r.error, "개념 요약 조회").toBeNull();
    expect(r.state, `확정 판 ${r.version} 의 개념 요약 — ${r.status}${r.errorCode ? ` ${r.errorCode}` : ""} · ${Math.round(r.ms / 1000)}초`).toBe("done");
    return r;
  });
  await step("F5.2 지금 판의 개념 요약이 「SUCCEEDED」·낡지 않음이고 회의 낱말(출시·결제·알림)을 담는다", async () => {
    // F2.6 의 할 일 수정이 판을 올리면 다시 생성됩니다 — 지금 판의 결과까지 기다립니다.
    const t = Date.now();
    let s = await conceptSummary(r.projectId);
    while (summaryState(s, s.approvalVersion) === "wait" && Date.now() - t < WAIT.projectSummary) {
      await new Promise((ok) => setTimeout(ok, 3_000));
      s = await conceptSummary(r.projectId);
    }
    const problems = summaryProblems(s, ["출시", "결제", "알림"]);
    const statements = s.result?.summary.statements ?? [];
    note("project-summary", { version: s.approvalVersion, status: s.status, stale: s.stale, waitedMs: Date.now() - t, problems,
      text: statements.map((x) => `${x.title}: ${x.explanation}`).join(" / ").slice(0, 1500) });
    expect(s.status, `지금 판 ${s.approvalVersion} 의 개념 요약 상태`).toBe("SUCCEEDED");
    expect(s.stale, "개념 요약이 지금 판보다 낡음").toBe(false);
    expect.soft(problems, "[업체] 개념 요약").toEqual([]);
  });
});

test("F3 채팅 이어받기 — 긴 답 도중 탭을 닫았다 다시 연다", async ({ a: page }) => {
  // F2 와 같이 F1 의 노트를 범위로 씁니다. 서버는 턴의 프레임을 Valkey Stream 에 쌓고, 다시 연 화면은 GET /messages 의 cursor 뒤부터 이어 받습니다.
  const path = f1Note();
  const reply = (p: Page) => p.getByTestId("assistant-message").last();
  const idle = (p: Page) => p.getByRole("button", { name: "보내기", exact: true });

  const { chatId, turnId } = await step("F3.1 새 대화에서 긴 답이 나올 질문을 보낸다", async () => {
    await page.goto(`${path}?view=full`);
    await agentTab(page);
    await newChat(page);
    // 「항목마다 세 문장 이상」: 20260925T152222Z 는 답이 14.7초에 끝나 다시 연 화면이 굳은 답만 받았습니다(이어받기 판정 불가).
    const { chatId, turnId } = await ask(page, "이 회의의 결정·할 일·열린 질문을 항목마다 근거 발화를 그대로 인용하고, 왜 그렇게 정했는지와 남은 위험, 다음에 확인할 것까지 항목마다 다섯 문장 이상으로 아주 자세히 정리해줘");
    return { chatId, turnId };
  });

  // 답이 흐르는 도중인지. 닫기 전에 끝나면 이어받기를 판정할 수 없습니다 — 통과로 읽지 않게 「긴 답 아님」으로 남기고 F3.3·F3.4 를 건너뜁니다.
  let prefix = "";
  await step("F3.2 답이 화면에 흘러나오기 시작할 때까지 기다린다", async () => {
    const streaming = page.locator('[data-testid="assistant-message"][data-streaming="true"]');
    const state = async () => (await streaming.count())
      ? ((await streaming.last().innerText()).trim().length >= 40 ? "흐름" : "")
      : (await idle(page).isVisible()) && (await reply(page).count()) > 0 ? "끝남" : "";
    const long = await waited("chat", (ms) => expect.poll(state, { timeout: ms, intervals: [300] }).not.toBe(""));
    const text = long && (await streaming.count()) ? (await streaming.last().innerText()).trim() : "";
    if (!text) {
      test.info().annotations.push({ type: "긴 답 아님", description: "탭을 닫기 전에 답이 끝났습니다 — 이어받기 판정 불가" });
      note("chat-short", { chars: (await reply(page).innerText().catch(() => "")).length });
      return;
    }
    prefix = text.slice(0, 40);
    note("chat-prefix", { chars: text.length, prefix });
  });

  let p = page;
  if (prefix) await step("F3.3 답이 흐르는 도중 탭을 닫는다", async () => {
    await page.close();
    await new Promise((r) => setTimeout(r, WAIT.tabClosed));
  });

  if (prefix) await step("F3.4 다시 열면 그 턴을 이어 받는다 — 재질문도, 처음부터 재생도 아님", async () => {
    p = await page.context().newPage(); watch(p, "A", "다시 연 탭 — 도는 답을 이어받나");
    let posts = 0, got: { activeTurnId: string | null; cursor: string | null; lastTurnStatus: string | null } | null = null;
    const afters: (string | null)[] = [];
    p.on("request", (r) => {
      if (r.method() === "POST" && /\/agent-chats\/[^/]+\/messages$/.test(r.url())) posts++;
      if (r.url().includes(`/turns/${turnId}/events`)) afters.push(new URL(r.url()).searchParams.get("after"));
    });
    p.on("response", async (r) => {
      if (got || r.request().method() !== "GET" || !r.url().includes(`/agent-chats/${chatId}/messages`)) return;
      const d = (await r.json().catch(() => null))?.data;
      if (d) got = reopenState(d, turnId);
    });
    await p.goto(`${path}?view=full`);
    await agentTab(p);
    await expect(reply(p)).toContainText(prefix.slice(0, 20), { timeout: WAIT.state });
    if (endedBeforeReopen({ turnId, postsAfterReopen: posts, activeTurnId: got?.activeTurnId ?? null, cursor: null, afters, prefix, final: "", stored: "", lastTurnStatus: got?.lastTurnStatus })) {
      test.info().annotations.push({ type: "긴 답 아님", description: "다시 열기 전에 답이 끝났습니다 — 이어받기 판정 불가" });
      note("chat-short", { phase: "reopen", turnId, activeTurnId: null, lastTurnStatus: got?.lastTurnStatus });
      return;
    }
    const streamingAtReopen = await p.locator('[data-testid="assistant-message"][data-streaming="true"]').last()
      .waitFor({ timeout: 3_000 }).then(() => true, () => false);
    if (streamingAtReopen) await snap(p, "이어받는중");
    expect(await waited("chat", (ms) => idle(p).waitFor({ timeout: ms })), "다시 연 뒤 답이 끝나지 않았습니다").toBe(true);
    const final = (await reply(p).innerText()).trim();
    await p.reload();
    await agentTab(p);
    await expect(reply(p)).toBeVisible({ timeout: WAIT.state });
    const stored = (await reply(p).innerText()).trim();
    const r = { turnId, postsAfterReopen: posts, activeTurnId: got?.activeTurnId ?? null, cursor: got?.cursor ?? null, afters, prefix, final, stored, lastTurnStatus: got?.lastTurnStatus ?? null, streamingAtReopen };
    const problems = resumeProblems(r);
    note("chat-resume", { ...r, final: final.slice(0, 300), stored: stored.slice(0, 300), finalChars: final.length, problems });
    await snap(p, "이어받기");
    expect(problems, "이어받기").toEqual([]);
  });

  await step("F3.5 턴이 끝난 뒤 다시 열어도 답 전체가 보인다", async () => {
    if (!p.isClosed()) await idle(p).waitFor({ timeout: WAIT.chat });
    // 사람처럼 앞 탭을 닫고 다시 엽니다 — 영상도 연 순서대로 닫혀 「탭 1·2·3」이 시간 순으로 읽힙니다.
    if (!p.isClosed()) await p.close();
    const q = await page.context().newPage(); watch(q, "A", "답이 끝난 뒤 다시 연 탭");
    await q.goto(`${path}?view=full`);
    await agentTab(q);
    await expect(reply(q)).toBeVisible({ timeout: WAIT.state });
    expect((await reply(q).innerText()).trim().length, "다시 연 화면에 답이 비었습니다").toBeGreaterThan(0);
    await snap(q, "다시열기");
    await q.close();
  });
});

test("F4 채팅 대화 흐름 — 같은 탭 새로고침 · 끝난 답 조회 · 새 대화 · 기록에서 이어 쓰기", async ({ a: page }) => {
  // F3 은 탭을 닫았다 새 탭으로 엽니다. 여기선 한 탭에서 사람이 하듯 새로고침하고, 대화를 새로 열고, 기록에서 앞 대화를 골라 이어 씁니다.
  const path = f1Note();
  const replies = page.getByTestId("chat-thread-view").getByTestId("assistant-message");
  const reply = replies.last();
  const streaming = page.locator('[data-testid="assistant-message"][data-streaming="true"]');
  const idle = page.getByRole("button", { name: "보내기", exact: true });
  let listUrl = "";
  page.on("request", (r) => { if (r.method() === "GET" && /\/v1\/workspaces\/[^/]+\/agent-chats(\?|$)/.test(r.url())) listUrl = r.url(); });
  const chats = async (): Promise<{ chatId: string; title: string }[]> =>
    listUrl ? ((await (await page.request.get(listUrl)).json().catch(() => null))?.data?.chats ?? []) : [];
  const open = async () => { await agentTab(page); await expect(page.getByLabel("메시지")).toBeVisible({ timeout: WAIT.state }); };

  const long = await step("F4.1 새 대화에서 긴 답을 부른다", async () => {
    await page.goto(`${path}?view=full`);
    await open();
    await newChat(page);
    return ask(page, "이 회의 대화를 처음부터 끝까지 발언 순서대로 빠짐없이 옮기되, 발언마다 누가 무슨 말을 왜 했는지 두세 문장으로 풀어 쓰고, 끝에 결정·할 일·열린 질문을 따로 자세히 정리해줘");
  });

  let prefix = "";
  await step("F4.2 답이 화면에 흘러나오기 시작할 때까지 기다린다", async () => {
    const state = async () => (await streaming.count())
      ? ((await streaming.last().innerText()).trim().length >= 40 ? "흐름" : "")
      : (await idle.isVisible()) && (await replies.count()) > 0 ? "끝남" : "";
    const ok = await waited("chat", (ms) => expect.poll(state, { timeout: ms, intervals: [300] }).not.toBe(""));
    prefix = ok && (await streaming.count()) ? (await streaming.last().innerText()).trim().slice(0, 40) : "";
    if (!prefix) test.info().annotations.push({ type: "긴 답 아님", description: "새로고침 전에 답이 끝났습니다 — 이어받기 판정 불가" });
    note("chat-prefix", { phase: "F4", prefix });
  });

  let r: Resume | null = null;
  if (prefix) await step("F4.3 같은 탭 새로고침 — 모인 만큼 보이고 이어서 흐른다", async () => {
    const t = track(page, long.chatId, long.turnId);
    await page.reload();
    await open();
    await expect(reply, "새로고침 뒤 모인 답").toContainText(prefix.slice(0, 20), { timeout: WAIT.state });
    const base = { turnId: long.turnId, postsAfterReopen: t.posts, activeTurnId: t.got?.activeTurnId ?? null, cursor: t.got?.cursor ?? null,
      afters: t.afters, prefix, final: "", stored: "", lastTurnStatus: t.got?.lastTurnStatus ?? null };
    if (endedBeforeReopen(base)) {
      test.info().annotations.push({ type: "긴 답 아님", description: "새로고침 전에 답이 끝났습니다 — 이어받기 판정 불가" });
      return;
    }
    const streamingAtReopen = await streaming.last().waitFor({ timeout: 3_000 }).then(() => true, () => false);
    let grewWhileStreaming: boolean | undefined;
    if (streamingAtReopen) {
      const len = async () => (await streaming.count()) ? (await streaming.last().innerText()).length : -1;
      const n0 = await len();
      grewWhileStreaming = await expect.poll(len, { timeout: 15_000, intervals: [300] }).toBeGreaterThan(n0).then(() => true, () => false);
      await snap(page, "새로고침-이어받는중");
    }
    expect(await waited("chat", (ms) => idle.waitFor({ timeout: ms })), "새로고침 뒤 답이 끝나지 않았습니다").toBe(true);
    r = { ...base, postsAfterReopen: t.posts, afters: t.afters, final: (await reply.innerText()).trim(), streamingAtReopen, grewWhileStreaming };
  });

  let final = "";
  await step("F4.4 끝난 답을 다시 조회 — 전체가 굳어서 보이고 흐름 표시가 없다", async () => {
    await idle.waitFor({ timeout: WAIT.chat });
    final = r?.final ?? (await reply.innerText()).trim();
    await page.reload();
    await open();
    await expect(reply).toBeVisible({ timeout: WAIT.state });
    const stored = (await reply.innerText()).trim();
    expect(await streaming.count(), "끝난 답에 흐름 표시").toBe(0);
    if (r) {
      const problems = resumeProblems({ ...r, stored });
      note("chat-resume", { phase: "F4", ...r, final: final.slice(0, 300), stored: stored.slice(0, 300), finalChars: final.length, problems });
      expect(problems, "새로고침 이어받기").toEqual([]);
    } else expect(stored.replace(/\s+/g, " "), "다시 조회한 답 ≠ 끝난 답").toBe(final.replace(/\s+/g, " "));
    await snap(page, "끝난답-조회");
  });

  const fresh = await step("F4.5 「새 대화」를 눌러 빈 대화에서 짧게 묻는다", async () => {
    await page.getByRole("button", { name: "새 대화" }).click();
    await expect(replies, "새 대화에 앞 대화 답이 남음").toHaveCount(0);
    const x = await ask(page, "이 회의의 주제를 한 문장으로만 말해줘");
    await waited("chat", (ms) => idle.waitFor({ timeout: ms }));
    await expect(replies).toHaveCount(1);
    return x;
  });

  let listed: string[] = [], followup = "";
  await step("F4.6 기록에서 앞 대화를 골라 이어 쓴다", async () => {
    const list = await chats();
    listed = list.map((c) => c.chatId);
    await page.getByRole("button", { name: "기록" }).click();
    const history = page.getByTestId("chat-history-view");
    const title = list.find((c) => c.chatId === long.chatId)?.title;
    const row = title ? history.getByRole("button").filter({ hasText: title }).first() : history.locator("button:not([aria-current])").nth(1);
    await snap(page, "기록");
    await row.click();
    await expect(reply, "고른 대화의 앞 답").toContainText(final.slice(0, 20), { timeout: WAIT.state });
    followup = (await ask(page, "방금 정리한 할 일 중 첫 번째만 한 문장으로 다시 말해줘", "none")).chatId;
    await waited("chat", (ms) => idle.waitFor({ timeout: ms }));
  });

  await step("F4.7 새로고침하면 방금 이어 쓴 대화가 앞 답과 함께 열린다", async () => {
    await page.reload();
    await open();
    await expect.poll(() => replies.count(), { timeout: WAIT.state }).toBeGreaterThanOrEqual(2).catch(() => {});
    const h = { first: long.chatId, fresh: fresh.chatId, listed, followup, answersAfterReload: await replies.count(), listedAfter: (await chats()).map((c) => c.chatId) };
    const problems = historyProblems(h);
    note("chat-history", { ...h, listed: h.listed.slice(0, 5), listedAfter: h.listedAfter.slice(0, 5), problems });
    await snap(page, "이어쓴대화");
    expect(problems, "대화 흐름").toEqual([]);
  });
});

/** 에이전트 탭에 질문 하나를 보내고 POST 202 의 chatId·turnId·요청 본문. `chip` 이면 보내기 전 회의록 칩 1개를 확인합니다(soft 는 기록만).
 *  🔴 fill() 을 쓰지 않습니다 — contenteditable 을 통째로 바꿔 미리 붙은 회의록 칩까지 지웁니다(첫 질문도 noteIds=[] 로 나갔습니다).
 *  🔴 click()+End 로는 캐럿이 칩(contenteditable=false) 쪽에 걸려 글자가 안 들어갔습니다 — 칩만 보내고 통과로 읽혔습니다(run 20260923T133810Z).
 *     캐럿을 편집기 맨 끝에 직접 두고 치고, 편집기와 요청 본문 둘 다에 질문이 들어갔는지 봅니다. */
async function ask(page: Page, text: string, chip: "hard" | "soft" | "none" = "hard") {
  const box = page.getByLabel("메시지"), chipEl = box.locator('[data-scope-chip="note"]');
  if (chip === "hard") await expect(chipEl, "[입력] 보내기 전 회의록 칩").toHaveCount(1, { timeout: 10_000 });
  if (chip === "soft") await expect.soft(chipEl, `[입력] 보내기 전 회의록 칩 — 「${text}」`).toHaveCount(1, { timeout: 10_000 });
  const chips = await chipEl.count();
  await box.evaluate((el) => {
    (el as HTMLElement).focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const sel = getSelection()!; sel.removeAllRanges(); sel.addRange(r);
  });
  await page.keyboard.type(text);
  await expect(box, "편집기에 질문이 들어갔나").toContainText(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/v1\/agent-chats\/[^/]+\/messages$/.test(r.url()), { timeout: WAIT.state });
  await page.getByRole("button", { name: "보내기", exact: true }).click();
  const r = await posted;
  const body = r.request().postDataJSON() as { message?: string; noteIds?: string[]; projectIds?: string[] } | null;
  const turnId: string = (await r.json().catch(() => null))?.data?.turnId;
  const chatId = r.url().split("/").at(-2)!;
  note("chat-turn", { chatId, turnId, status: r.status() });
  expect(r.status(), "메시지 POST").toBe(202);
  expect(String(body?.message ?? ""), "요청 본문 message 에 질문이 있나").toContain(text);
  return { chatId, turnId, body, chips };
}

/** 다시 연 화면이 그 턴을 어떻게 받는지 — 새 POST 수, 첫 GET /messages 의 activeTurn·cursor, events 요청의 after. */
function track(p: Page, chatId: string, turnId: string) {
  const t = { posts: 0, got: null as ReturnType<typeof reopenState> | null, afters: [] as (string | null)[] };
  p.on("request", (r) => {
    if (r.method() === "POST" && /\/agent-chats\/[^/]+\/messages$/.test(r.url())) t.posts++;
    if (r.url().includes(`/turns/${turnId}/events`)) t.afters.push(new URL(r.url()).searchParams.get("after"));
  });
  p.on("response", async (r) => {
    if (t.got || r.request().method() !== "GET" || !r.url().includes(`/agent-chats/${chatId}/messages`)) return;
    const d = (await r.json().catch(() => null))?.data;
    if (d) t.got = reopenState(d, turnId);
  });
  return t;
}

/** F2.6 이 볼 프로젝트 이름. 이번 실행이면 F1.1 이 쓴 note.project, QA_NOTE_URL 로 뒤만 돌면 그 노트의 projectName(GET /v1/notes). */
async function projectOf(page: Page, path: string) {
  if (!process.env.QA_NOTE_URL && existsSync(`${RUN}/note.project`)) return readFileSync(`${RUN}/note.project`, "utf8").trim();
  const r = await page.request.get(`/v1/notes/${path.split("/").pop()}`);
  return String((await r.json()).data.projectName);
}

/** 녹음 시작(t0) → 첫 실시간 정리 후보가 원장에 설 때까지 3초마다. `live-time` 한 줄(ms·첫 유형). 녹음 대기만큼 안 오면 ms=null. */
async function liveClock(page: Page, t0: number) {
  const noteId = new URL(page.url()).pathname.split("/").pop();
  let first: Proposal | undefined, polls = 0;
  try {
    while (!first && Date.now() - t0 < WAIT.record) {
      await new Promise((ok) => setTimeout(ok, 3_000));
      first = ((await (await page.request.get(`/v1/notes/${noteId}/proposals`)).json())?.data?.proposals ?? [])[0];
      polls++;
    }
  } catch (e) { return note("live-time", { ms: null, polls, error: String(e).split("\n")[0].slice(0, 200) }); }
  note("live-time", { ms: first ? Date.now() - t0 : null, firstKind: first?.kind ?? null, polls });   // kind 는 events 줄의 칸이라 못 씀
}

/** 녹음 30초쯤 같은 노트를 두 번째 탭으로 열고, 처음 그린 줄 수보다 줄이 늘어나는지 봅니다. 녹음 대기와 나란히 돕니다. */
async function lateSubscriber(page: Page) {
  try {
    await page.waitForTimeout(30_000);
    const p2 = await page.context().newPage(); watch(p2, "A2", "늦게 들어온 탭 — 전사가 이어 붙나");
    try {
      await p2.goto(`${new URL(page.url()).pathname}?view=full&tab=transcript`);
      const lines = p2.getByRole("tabpanel", { name: "스크립트" }).getByRole("article");
      await lines.first().waitFor({ timeout: WAIT.lateLine });
      // 처음 불러온 전사(HTTP)가 다 그려진 뒤의 줄 수에서 셉니다 — 그 뒤 늘어난 줄은 늦게 붙은 구독으로만 옵니다.
      await p2.waitForLoadState("networkidle");
      const n0 = await lines.count();
      const ok = await waited("lateLine", (ms) => expect.poll(() => lines.count(), { timeout: ms }).toBeGreaterThan(n0));
      const n1 = await lines.count();
      await snap(p2, "늦은구독", "F1.9");
      return { n0, n1, ok };
    } finally { await p2.close(); }
  } catch (e) { return { error: String(e).split("\n")[0] }; }
}

/** 회의 종료(F1.7 의 note.ready) → 분석 흐름이 검토 가능·확정·실패가 될 때까지. 끝나면 `analysis-time` 한 줄. 첫 조회에 이미 끝났으면 upperBound. */
async function analysisClock(page: Page, noteId: string) {
  const ended = events().find((e) => e.kind === "note.ready")?.at ?? null;
  const t0 = Date.now();
  let status = "", polls = 0;
  try {
    while (Date.now() - t0 < WAIT.analysisDone) {
      status = (await (await page.request.get(`/v1/notes/${noteId}/analyses/flow`)).json())?.data?.status ?? "";
      polls++;
      if (["REVIEWABLE", "CONFIRMED", "ANALYSIS_FAILED"].includes(status)) break;
      await new Promise((ok) => setTimeout(ok, 3_000));
    }
  } catch { return; }   // 페이지가 닫힘 — F2 가 먼저 끝났습니다
  const at = Date.now();
  note("analysis-time", { status, endedAt: ended, ms: ended ? at - Date.parse(ended) : null, polls, upperBound: polls === 1 });
}

// 개념 요약은 web 에 화면이 없습니다(web dev 9eece1c 까지). server 의 internal API 를 env 네트워크로 직접 묻습니다 — kit 의 mail() 과 같은 길.
// ponytail: compose 기본 토큰(lab-internal-<env>)만 압니다. LAB_INTERNAL_TOKEN 으로 바꾼 env 면 run.sh 가 넘겨야 합니다.
async function conceptSummary(projectId: string): Promise<ConceptSummary> {
  const q = new URLSearchParams({ workspaceId: WS, requestedBy: "0QA00000000A1" });
  const r = await fetch(`http://server:8080/internal/v1/projects/${projectId}/knowledge/concept-summary?${q}`,
    { headers: { "X-Internal-Token": `lab-internal-${process.env.QA_ENV}` } });
  if (r.status !== 200) throw new Error(`개념 요약 조회 ${r.status}`);
  return (await r.json()).data;
}

/** 검토 완료(t0) → 확정 판의 개념 요약이 끝날 때까지 3초마다. 끝나면 `project-summary-time` 한 줄. */
async function summaryClock(projectId: string, t0: number) {
  let version = -1, polls = 0, state: ReturnType<typeof summaryState> = "wait", last: ConceptSummary | null = null, error: string | null = null;
  while (Date.now() - t0 < WAIT.projectSummary) {
    try { last = await conceptSummary(projectId); } catch (e) { error = String(e).split("\n")[0]; break; }
    if (version < 0) version = last.approvalVersion;   // 확정이 같은 트랜잭션에서 올린 판
    polls++;
    if ((state = summaryState(last, version)) !== "wait") break;
    await new Promise((ok) => setTimeout(ok, 3_000));
  }
  const r = { projectId, version, state, ms: Date.now() - t0, polls, error, status: last?.status ?? null, errorCode: last?.generation?.errorCode ?? null };
  note("project-summary-time", { ...r, upperBound: polls === 1 && state !== "wait" });
  return r;
}

/** 「새 대화」가 있으면 누릅니다. 대화가 하나도 없으면 버튼 없이 빈 대화가 열려 있습니다. */
async function newChat(p: Page) {
  const fresh = p.getByRole("button", { name: "새 대화" });
  if (await fresh.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await fresh.click();
}

/** 노트 전체 화면의 「내 에이전트」. web d37e8a7(APP-863)부터 탭이 아니라 늘 서는 레일이고, 옛 web 은 탭입니다.
 *  접혀 있으면 엽니다. hydrate 전에 누른 클릭은 먹지 않아서 편집기가 설 때까지 다시 봅니다. */
async function agentTab(p: Page) {
  const tab = p.getByRole("tab", { name: "내 에이전트" }), open = p.getByRole("button", { name: "내 에이전트 열기" });
  await expect(async () => {
    if (await tab.isVisible()) await tab.click();
    else if (await open.isVisible()) await open.click();
    await expect(p.getByLabel("메시지")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: WAIT.state });
}
