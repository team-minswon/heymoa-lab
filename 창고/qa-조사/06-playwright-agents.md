# 06 · Playwright 공식 test agents (planner · generator · healer)

조사일 2026-09-17. 기준: Playwright `main` (릴리스 노트 최신 = 1.63).
1차 출처 = playwright.dev 문서, `microsoft/playwright` 저장소 소스, 릴리스 노트, GitHub issues.

---

## 0. 한 줄 결론

세 개의 **에이전트 정의 파일**(마크다운/TOML 프롬프트 + 툴 허용목록)과 **전용 MCP 서버 하나**(`npx playwright run-test-mcp-server`, `@playwright/test`에 내장)가 전부다.
모델·토큰은 전부 **네가 쓰는 에이전트 호스트**(Claude Code / VS Code Copilot / Codex / OpenCode)에서 나간다. Playwright는 모델을 제공하지 않는다.

---

## 1. 무엇이 있나 — 셋의 입출력

문서 원문: "Playwright comes with three Playwright Test Agents out of the box: **🎭 planner**, **🎭 generator** and **🎭 healer**."
([test-agents-js.md](https://github.com/microsoft/playwright/blob/main/docs/src/test-agents-js.md))

| | 입력 | 출력 | 떨어지는 곳 |
|---|---|---|---|
| **planner** | ① 평문 요청("Generate a plan for guest checkout.") ② `seed test` ③ (선택) PRD | 마크다운 테스트 플랜 | `specs/basic-operations.md` |
| **generator** | `specs/` 의 마크다운 플랜 | 실행 가능한 Playwright 테스트 파일 | `tests/` (플랜 항목과 1:1) |
| **healer** | **실패한 테스트 이름** | 통과하는 테스트, 또는 skip 된 테스트 | 기존 테스트 파일을 in-place 수정 |

문서 원문 인용:

- planner: "explores the app and produces a Markdown test plan"
- generator: "transforms the Markdown plan into the Playwright Test files"
- healer: "executes the test suite and automatically repairs failing tests"
- planner 출력: "A Markdown test plan saved as `specs/basic-operations.md`. The plan is human-readable but precise enough for test generation."
- generator 출력: "A test suite under `tests/`" / "Generated tests may include initial errors that can be healed automatically by the healer agent"
- healer 출력: "A passing test, or a skipped test if the healer believes that functionality is broken."

### 파일 구조 (문서 원문 그대로)

```
repo/
  .github/                    # agent definitions
  specs/                      # human-readable test plans
    basic-operations.md
  tests/                      # generated Playwright tests
    seed.spec.ts              # seed test for environment
    tests/create/add-valid-todo.spec.ts
  playwright.config.ts
```

### 생성된 테스트의 머리말 규약

generator가 쓰는 파일 맨 위에 출처 두 줄이 박힌다 (문서 예제):

```ts
// spec: specs/basic-operations.md
// seed: tests/seed.spec.ts
```

파일 하나에 테스트 하나, `describe` 이름은 플랜의 최상위 항목, 테스트 제목은 시나리오 이름, 각 스텝 앞에 플랜의 스텝 문장을 주석으로.
([playwright-test-generator.agent.md](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-generator.agent.md))

---

## 2. 설치·실행

### 명령

```bash
npx playwright init-agents --loop=vscode
npx playwright init-agents --loop=claude
npx playwright init-agents --loop=codex
npx playwright init-agents --loop=opencode
```

문서가 소개하는 건 위 넷. **CLI 가 실제로 받는 값은 여섯이다**:
`['claude', 'codex', 'copilot', 'opencode', 'vscode', 'vscode-legacy']`
([program.ts:165](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/program.ts))

기타 옵션 (같은 파일):

| 옵션 | 뜻 |
|---|---|
| `-c, --config <file>` | seed test 를 찾을 설정 파일 |
| `--project <project>` | seed test 를 놓을 프로젝트 |
| `--prompts` | 프롬프트 템플릿(슬래시 커맨드)까지 같이 생성 |

문서 주의문: "These definitions should be regenerated whenever Playwright is updated to pick up new tools and instructions." → **Playwright 올릴 때마다 `init-agents` 재실행**.

### 호스트별로 무엇이 떨어지나

`generateAgents.ts` 소스 기준 ([generateAgents.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/generateAgents.ts)):

| `--loop` | 에이전트 정의 위치 | MCP 설정 | 프롬프트(`--prompts`) | 비고 |
|---|---|---|---|---|
| `claude` | `.claude/agents/<name>.md` | `.mcp.json` 에 `playwright-test` 추가 | `.claude/prompts/` | 툴은 `mcp__playwright-test__<tool>` 로 변환 |
| `codex` | `.codex/agents/<name>.toml` | TOML 안 `[mcp_servers.playwright-test]` | `.codex/prompts/` | 이름이 snake_case (`playwright_test_planner`). `sandbox_mode` = healer만 `workspace-write`, 나머지 `read-only` |
| `opencode` | `.opencode/prompts/<name>.md` + `opencode.json` | `opencode.json` 안 `mcp` | `.opencode/prompts/` | `agent.<name>.mode = "subagent"` |
| `copilot` (기본값) | `.github/agents/<name>.agent.md` | `.vscode/mcp.json` 에 병합 + `.github/workflows/copilot-setup-steps.yml` 생성 | `.github/prompts/*.prompt.md` | 콘솔에 **GitHub > Settings > Copilot > Coding agent > MCP configuration** 에 붙여넣으라는 JSON 을 출력한다(수동 단계). 모델 고정: `Claude Sonnet 4.6` |
| `vscode-legacy` | `.github/chatmodes/<이모지 이름>.chatmode.md` | `.vscode/mcp.json` | 없음 | 구식 chatmode 형식 |

`copilot` 로 돌리면 예전 chatmode/agent 파일들(` 🎭 planner.chatmode.md` 등)을 **지운다**.

### 공통으로 만들어지는 것

`initRepo()` 가 호스트와 무관하게:

1. `specs/` 폴더 + `specs/README.md` (없으면)
2. seed 파일 (없으면) — 기본 경로 `<project.testDir>/seed.spec.ts`

### VS Code 최소 버전

문서 note 원문: "VS Code v1.105 (released October 9, 2025) is needed for the agentic experience to function properly in VS Code."

### Cursor 는?

**공식 지원 없음.** 커뮤니티 PR [#42245](https://github.com/microsoft/playwright/pull/42245) 가 `.cursor/agents` 지원을 붙였으나 **거절·클로즈**.
pavelfeldman: "Closing this, we want all coding agents to align on agents folder as much as possible, including claude."
같은 이슈에서 메인테이너: "Cursor does not (yet?) support agents. VS Code, Copilot Coding Agent, Claude Code, Opencode support agents." ([#38109 코멘트](https://github.com/microsoft/playwright/issues/38109))

---

## 3. 버전

| 항목 | 값 | 출처 |
|---|---|---|
| 최초 도입 | **1.56** | [릴리스 노트 1.56](https://github.com/microsoft/playwright/blob/main/docs/src/release-notes-js.md) — "Introducing Playwright Test Agents, three custom agent definitions designed to guide LLMs through the core process of building a Playwright test" |
| 최소 `@playwright/test` | **1.56** | 위 |
| 1.56 릴리스 시점 브라우저 | Chromium 141 / Firefox 142 / WebKit 26 | 같은 노트 |
| 현재 | 문서 어디에도 "experimental" 표기 **없음**. 공식 문서 `/docs/test-agents` 정식 페이지 | [test-agents-js.md](https://github.com/microsoft/playwright/blob/main/docs/src/test-agents-js.md) |
| 단, 뒷단 MCP 명령은 | `run-test-mcp-server` 는 CLI 에서 `{ hidden: true }` — `--help` 에 안 나온다 | [program.ts:141](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/program.ts) |
| 언어 | **TypeScript/JavaScript 전용** | Python [#38610](https://github.com/microsoft/playwright/issues/38610), Java [#38759](https://github.com/microsoft/playwright/issues/38759), C# [#40560](https://github.com/microsoft/playwright/issues/40560) 전부 미지원/미해결 |

1.56 이후 이 기능 자체에 대한 릴리스 노트 항목은 1.57~1.63 에 **없다**(코드는 계속 리팩터됨). 1.63 노트에는 test agents 언급 없음.

---

## 4. seed test 가 정확히 무엇인가

문서 원문:

> Seed tests provide a ready-to-use `page` context to bootstrap execution.

> - Planner will run this test to execute all the initialization necessary for your test including the global setup, project dependencies and all the necessary fixtures and hooks.
> - Planner will also use this seed test as an example of all the generated tests.

**두 역할**이다.

1. **환경 부팅**: planner/generator 가 `planner_setup_page` / `generator_setup_page` 툴을 부르면, Playwright 가 이 seed 테스트를 실제로 실행해서 global setup·프로젝트 의존성·픽스처·훅을 전부 태운 뒤 그 `page` 를 에이전트에 넘긴다. 즉 로그인 상태, 커스텀 픽스처, baseURL 이 이미 적용된 브라우저를 준다.
2. **양식 견본**: 생성될 모든 테스트가 이 파일의 import 스타일·구조를 따라한다. 커스텀 픽스처를 쓰면 생성물도 그 픽스처를 쓴다.

### 공식 예제 두 벌

문서의 예제 (커스텀 픽스처 케이스):

```js title="Example: seed.spec.ts"
import { test, expect } from './fixtures';

test('seed', async ({ page }) => {
  // this test uses custom fixtures from ./fixtures
});
```

`init-agents` 가 자동 생성하는 기본 내용 ([seed.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/mcp/test/seed.ts)):

```ts
import { test, expect } from '@playwright/test';

test.describe('Test group', () => {
  test('seed', async ({ page }) => {
    // generate code here.
  });
});
```

### 탐색 규칙 (소스 기준)

- 프로젝트의 테스트 파일 중 **파일명에 `seed` 가 들어간 첫 파일**을 seed 로 쓴다 (`findSeedFile`: `path.basename(file).includes('seed')`).
- 없으면 `path.resolve(project.testDir, 'seed.spec.ts')` 에 만든다.
- `--project` 를 안 주면 `findTopLevelProjects(fullConfig)[0]` 이 선택된다.

플랜 마크다운에는 시나리오 그룹마다 `**Seed:** \`tests/seed.spec.ts\`` 줄이 박히고, generator 가 그걸 읽어 `// seed:` 주석으로 옮긴다.

---

## 5. Playwright MCP 와의 관계

### 핵심: `@playwright/mcp` 는 **필요 없다**

에이전트들이 붙는 MCP 서버는 `npx playwright run-test-mcp-server` — **`@playwright/test` 패키지에 내장된 별개 서버**다. 서버 키 이름은 `playwright-test`.
`generateAgents.ts` 가 생성하는 `.mcp.json`:

```json
{
  "mcpServers": {
    "playwright-test": {
      "command": "npx",
      "args": ["playwright", "run-test-mcp-server"]
    }
  }
}
```

(Windows 는 `cmd /c npx …` — [#39221](https://github.com/microsoft/playwright/pull/39221) 로 수정됨.)

이건 `@playwright/mcp`(범용 브라우저 자동화 MCP)와 다르다. 툴 세트가 다르다:
`playwright-test` 에는 `test_run` / `test_debug` / `test_list` / `planner_setup_page` / `planner_save_plan` / `generator_setup_page` / `generator_read_log` / `generator_write_test` / `browser_verify_*` 같은 **테스트 러너 전용 툴**이 있다.

### 에이전트별 툴 허용목록 (정의 파일 frontmatter 원문)

| 에이전트 | 툴 |
|---|---|
| planner | `search` + `browser_click/close/console_messages/drag/evaluate/file_upload/handle_dialog/hover/navigate/navigate_back/network_request(s)/press_key/run_code_unsafe/select_option/snapshot/take_screenshot/type/wait_for` + `planner_setup_page`, `planner_save_plan` |
| generator | `search` + `browser_*` (조작계) + `browser_verify_element_visible/list_visible/text_visible/value` + `generator_setup_page`, `generator_read_log`, `generator_write_test` |
| healer | `search`, **`edit`** + `browser_console_messages/evaluate/generate_locator/network_request(s)/snapshot` + `test_debug`, `test_list`, `test_run` |

→ **healer 만 파일 수정 권한(`edit`)을 가진다.** planner 는 파일을 못 고치고 `planner_save_plan` 으로만 플랜을 저장한다. generator 도 `generator_write_test` 로만 쓴다. Codex loop 에서 이게 `sandbox_mode` 로 그대로 나타난다(planner/generator `read-only`, healer `workspace-write`).

### "접근성 트리 기반" 이 무슨 뜻인가

`@playwright/mcp` README 원문:

> This server enables LLMs to interact with web pages through **structured accessibility snapshots, bypassing the need for screenshots or visually-tuned models**.
> - **Fast and lightweight**. Uses Playwright's accessibility tree, not pixel-based input.
> - **LLM-friendly**. No vision models needed, operates purely on structured data.
> - **Deterministic tool application**. Avoids ambiguity common with screenshot-based approaches.

([playwright-mcp README](https://github.com/microsoft/playwright-mcp/blob/main/README.md))

**스크린샷을 아예 못 보는 건 아니다.** planner 에게는 `browser_take_screenshot` 이 허용목록에 있다. 다만 planner 정의 파일이 명시적으로 말린다:

> "Do not take screenshots unless absolutely necessary"

즉 기본은 aria snapshot(YAML 형태의 접근성 트리) 텍스트를 읽고 판단하고, 스크린샷은 예외.
generator/healer 에는 `browser_take_screenshot` 이 **아예 없다**.

부작용 하나: 접근성 트리에는 **뷰포트 밖 요소도 전부 포함된다**. 메인테이너 답변 원문:

> "Off-screen elements being included is by design, it means that the agent can understand the entire page without needing to scroll, a massive advantage over screenshot-based approaches."
> ([#39955](https://github.com/microsoft/playwright/issues/39955))

CSS 로 영구히 숨긴 요소·`inert` 처리 요소도 트리에 들어오는 케이스가 보고돼 있고 **현재 open**. 그래서 "사용자가 절대 도달 못 하는 요소에 대한 테스트"를 planner 가 만들 수 있다.

---

## 6. healer 의 실제 동작

### 문서가 말하는 것

> When the test fails, the healer agent:
> * Replays the failing steps
> * Inspects the current UI to locate equivalent elements or flows
> * Suggests a patch (e.g., locator update, wait adjustment, data fix)
> * Re-runs the test until it passes or until guardrails stop the loop

### "skip 으로 바꾼다" — 원문 확인 결과

**문서에는 "skipped" 로만 적혀 있다.** 원문:

> **Output**
> * A passing test, or a skipped test if the healer believes that functionality is broken.

**실제 지시문에는 `test.fixme()` 로 적혀 있다.** 에이전트 정의 파일 원문
([playwright-test-healer.agent.md](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-healer.agent.md)):

> - If the error persists and you have high level of confidence that the test is correct, mark this test as `test.fixme()` so that it is skipped during the execution. Add a comment before the failing step explaining what is happening instead of the expected behavior.

→ **문서의 "skipped" = 소스의 `test.fixme()`.** 확인됨. 조건은 "에러가 계속되고, **테스트 쪽이 맞다는 확신이 높을 때**".

### 정의 파일에 박힌 다른 행동 규칙 (전부 원문)

| 규칙 | 의미 |
|---|---|
| "Run all tests using `test_run` tool to identify failing tests" | **전체 스위트를 돌린다.** 실패 하나만 주더라도 시작은 전수 |
| "For each failing test run `test_debug`" | 중단점으로 멈춰 세운 뒤 snapshot·console·network 로 조사 |
| "If multiple errors exist, fix them one at a time and retest" | 하나씩 |
| "Do not ask user questions, you are not interactive tool, do the most reasonable thing possible to pass the test." | **질문 안 한다.** 통과시키는 쪽으로 밀어붙인다 |
| "Never wait for networkidle or use other discouraged or deprecated apis" | `networkidle` 금지 |
| "For inherently dynamic data, utilize regular expressions to produce resilient locators" | 동적 값은 정규식 로케이터로 |
| 모델 | 정의 파일 frontmatter `model: sonnet` (copilot loop 에서는 `Claude Sonnet 4.6` 로 고정 기입) |

⚠ **"do the most reasonable thing possible to pass the test" 가 위험 지점.** 테스트를 통과시키는 게 목표지 회귀를 잡는 게 목표가 아니다. 진짜 버그를 로케이터 수정으로 덮을 수 있다.

### 셋을 묶는 체인 프롬프트

`--prompts` 를 주면 `playwright-test-coverage` 프롬프트가 깔린다. 내용 ([playwright-test-coverage.prompt.md](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-coverage.prompt.md)):

1. `#playwright-test-planner` 호출 (task / seed-file / plan-file)
2. 플랜의 각 케이스마다 `#playwright-test-generator` 호출 — **"one after another, not in parallel"**
3. `#playwright-test-healer` 호출: "Run all tests and fix the failing ones one after another."

병렬 금지가 프롬프트에 명시돼 있다. 이유는 §8 참조.

---

## 7. 비용

### 공식 문서가 말하는 것: **없다.**

`test-agents-js.md` 전문에 cost / token / pricing / billing 단어 **없음**. 확인함.

### 구조상 토큰이 어디서 나가나 (소스 기준 추론 — 명시 아님)

- Playwright 는 **모델을 제공하지 않는다**. 에이전트 정의는 프롬프트 + 툴 허용목록 파일일 뿐이다.
- 따라서 **호스트의 구독/API 키로 전부 나간다**: Claude Code 구독(또는 Anthropic API), GitHub Copilot 시트, Codex 구독, OpenCode 가 붙인 프로바이더.
- `model: sonnet` 은 frontmatter 힌트로, 호스트가 그 모델을 고를 수 있으면 고른다.
- 토큰이 무거운 지점: **접근성 트리 snapshot**. 페이지 전체(뷰포트 밖 포함)를 텍스트로 컨텍스트에 붓는다.

### 실측 하나 (블로그, 1차 출처 아님 — §9 참조)

한 명의 Claude Code 실측치. 공식 수치가 아니다.

| 에이전트 | 5시간 창 소모 | 토큰 |
|---|---|---|
| planner | 78% | 156k |
| generator | 39% | 78k |
| healer | 46% (런타임은 가장 김) | 93k |

같은 글: MCP 경로 114k vs CLI 경로 27k 토큰 — "roughly 57% versus 13.5% of Claude's 5 hour window."
([dev.to / Ben Weese](https://dev.to/ben_weese/building-playwright-agents-lessons-from-the-deep-trenches-3mk7))

### 참고: Playwright 스스로 MCP 가 비싸다고 적어 뒀다

`playwright-mcp` README 원문:

> **CLI**: Modern coding agents increasingly favor CLI-based workflows exposed as SKILLs over MCP because CLI invocations are more token-efficient: they avoid loading large tool schemas and verbose accessibility trees into the model context…
> **MCP**: MCP remains relevant for specialized agentic loops that benefit from persistent state, rich introspection, and iterative reasoning over page structure, such as exploratory automation, **self-healing tests**, or long-running autonomous workflows where maintaining continuous browser context outweighs token cost concerns.

→ Playwright 본인들도 "MCP 는 토큰 비싸다, 다만 self-healing 같은 루프엔 그 값을 치를 만하다" 는 입장. 그리고 `npx playwright init-skills` 라는 CLI+SKILL 경로가 따로 있다(`playwright-cli`, `playwright-component-testing`, `playwright-trace` 스킬을 `.claude/skills/` 또는 `.agents/skills/` 에 설치). ([init-agents.spec.ts](https://github.com/microsoft/playwright/blob/main/tests/mcp/init-agents.spec.ts))

---

## 8. 공식적으로 명시된 한계 / 주의

### 문서에 적힌 것

| 항목 | 원문 |
|---|---|
| 재생성 필수 | "These definitions should be regenerated whenever Playwright is updated to pick up new tools and instructions." |
| VS Code 버전 | "VS Code v1.105 (released October 9, 2025) is needed for the agentic experience to function properly in VS Code." |
| generator 결과물이 깨질 수 있음 | "Generated tests may include initial errors that can be healed automatically by the healer agent" |
| healer 가 포기할 수 있음 | "or until guardrails stop the loop" / "a skipped test if the healer believes that functionality is broken" |
| 1:1 매핑은 best-effort | "aligned one-to-one with specs **wherever feasible**" |

### 소스·이슈 트래커에서 메인테이너가 못 박은 것

| 한계 | 근거 |
|---|---|
| **MCP 없이는 불가능.** 엔터프라이즈에서 MCP 금지면 답 없음 | [#38703](https://github.com/microsoft/playwright/issues/38703) — dgozman: "there is no way to make Playwright agent work without access to tools. You'll have to allow `playwright-test` mcp in your IDE." / pavelfeldman: "Can't have tools separate from the agents since those are tightly coupled." |
| **healer 병렬 실행 미지원.** 여러 healer 를 동시에 돌리면 하나만 끝나고 나머지는 무한 대기 | [#39235](https://github.com/microsoft/playwright/issues/39235) — dgozman: "this is not a supported scenario, unfortunately." 원인은 `claimStdio()` 가 `process.stdout.write` 를 몽키패치해 MCP JSON-RPC 응답을 삼킨다는 것. coverage 프롬프트의 "not in parallel" 이 이것 |
| **MCP 서버는 workspace 루트(=`node_modules` 가 있는 곳)에서 떠야 한다** | [#38109](https://github.com/microsoft/playwright/issues/38109) — pavelfeldman: "This happens when your Playwright MCP tool starts outside of your workspace (not where you have your node_modules)." 모노레포에서 `playwright/` 하위에 별도 `node_modules` 를 두면 `Playwright Test did not expect test.describe() to be called here` 로 죽는다 |
| **TS/JS 전용** | Python [#38610](https://github.com/microsoft/playwright/issues/38610) / Java [#38759](https://github.com/microsoft/playwright/issues/38759) / C# [#40560](https://github.com/microsoft/playwright/issues/40560) 전부 미지원 |
| **Cursor 미지원** (공식적으로 지원할 생각 없음) | [#42245](https://github.com/microsoft/playwright/pull/42245) 거절 |
| **기존 POM 을 활용하지 못한다 — 중복 코드 양산** | [#37735](https://github.com/microsoft/playwright/issues/37735). Skn0tt: "We're looking into performing some finetuning/train on our Agents system. Making this effective largely depends on the style and complexity of POM used." → **여전히 미해결** |
| **접근성 트리에 뷰포트 밖·숨김 요소가 들어온다** | [#39955](https://github.com/microsoft/playwright/issues/39955) **open**. 팀 답: "It's unclear what the right behaviour is in this case" |
| 생성된 에이전트 정의의 YAML 이 깨진 적 있음 | [#38806](https://github.com/microsoft/playwright/issues/38806), [#39147](https://github.com/microsoft/playwright/issues/39147) (둘 다 closed) |
| generator 정의 파일 예제에 지금도 문법 오류가 있음 | [#42743](https://github.com/microsoft/playwright/issues/42743) **open** — `async { page } =>` (괄호 누락). 수정 PR [#42744](https://github.com/microsoft/playwright/pull/42744) 도 open |

---

## 9. 실사용 후기 — 구체적인 것만

⚠ 이 절만 1차 출처가 아니다. 개인 블로그.

### Ben Weese, "Adding Playwright Agents: Lessons from the Deep Trenches" (dev.to)

[링크](https://dev.to/ben_weese/building-playwright-agents-lessons-from-the-deep-trenches-3mk7)

**숫자**

| | |
|---|---|
| generator 산출 | 47개 테스트 |
| 최초 통과 / 실패 | 29 / 18 |
| healer 이후 통과 | 45 (2건은 "버그" 라고 표시했으나 **둘 다 오탐**) |

**잘 된 것**

- `CLAUDE.md` 를 붙이니 에이전트 성능이 크게 올랐다. generator 가 기존 코드베이스 규약(page object, locator 파일)을 따라 썼다.
- healer 가 깨진 로케이터를 자율적으로 고쳤다 — 테스트 실행 → UI 검사 → 수정 반복.

**안 된 것 (중요)**

- **검증이 부실했다.** 필터 테스트가 URL 이 바뀌는 것만 확인하고 **테이블 내용이 필터와 맞는지는 전혀 안 봤다**. "September 9, 1947" 로 필터를 걸어도 무관한 레코드가 나오면 그냥 통과.
- **중복 생성.** generator 는 "always creates a new spec file" — 기존 테스트가 있는지 확인하지 않는다. 자동 실행하면 중복이 확정적으로 쌓인다.
- **과잉 구현.** UI 가 URL 로 필터를 자동 적용하는데, generator 가 날짜 범위를 직접 계산해 URL 파라미터를 수동으로 붙였다.

**저자 결론 원문**: "AI agents will do exactly what you ask. They will not infer what 'good test coverage' means."
→ planner 산출물이 얕았던 건 에이전트 실패가 아니라 **프롬프트 부족**이었다는 진단.

**저자의 후속 계획**: planner 를 페이지 분석 / 시나리오 생성 둘로 쪼개기, healer 에 `--grep` + `--reporter=json` 로 범위 좁히기, generator 에 기존 spec 탐지 추가.

### Debbie O'Brien (Playwright 팀), healer 워크스루 (dev.to)

[링크](https://dev.to/debs_obrien/fixing-failing-tests-automatically-with-playwrights-new-healer-agent-13ck)

- healer 가 백엔드 API 실패(`Failed to fetch`)를 만나자 `test.fixme` 로 표시하고 **왜 그랬는지 설명 코멘트를 남겼다**. 문서의 "skipped" 를 실제로 관찰한 기록.
- 한계 항목은 따로 나열 안 함. (팀 소속 글이라 마케팅 성격 있음)

### 이슈 트래커에서 읽히는 실사용 마찰 (재현 보고 기준)

- **v1.56 직후 `test.describe()` 에러가 다발**: [#37749](https://github.com/microsoft/playwright/issues/37749) 상단 배너 원문 — "For those that are experiencing this issue: **update to VS Code v1.105** before using Playwright Test Agents!!!". 같은 이슈에 "loop=vscode doesn't even do anything for me" 보고도 있음.
- **커스텀 픽스처(`test.extend<>()`, `mergeTests()`)에서 MCP 툴이 무한 대기**: [#38109](https://github.com/microsoft/playwright/issues/38109). `test_list` / `test_debug` 가 **타임아웃도 에러도 없이** 멈춘다. 원인은 cwd 문제로 결론났지만, 모노레포 구조를 가진 팀에게는 실질적 진입 장벽.
- `run-test-mcp-server` 가 `.playwright-mcp/` 아티팩트를 프로젝트 `outputDir` 이 아니라 **워크스페이스 루트에** 쓴다: [#42384](https://github.com/microsoft/playwright/issues/42384) — 정보 부족으로 클로즈. `.gitignore` 에 넣어야 한다.

---

## 10. 도입하려면 실제로 뭐가 필요한가 — 체크리스트

전부 위 근거에서 도출. 순서대로.

| # | 할 것 | 근거 |
|---|---|---|
| 1 | `@playwright/test` ≥ 1.56 | 릴리스 노트 1.56 |
| 2 | 호스트 결정: **Claude Code / VS Code(1.105+) / Copilot Coding Agent / Codex / OpenCode 중 하나**. Cursor 는 탈락 | #42245, #38109 |
| 3 | `playwright.config.ts` 가 있는 디렉터리 = MCP 서버의 cwd 가 되도록 보장 (모노레포면 여기서 막힌다) | #38109 |
| 4 | `npx playwright init-agents --loop=claude --prompts` (프로젝트 여럿이면 `--project`) | program.ts |
| 5 | seed 파일을 손으로 채운다 — 로그인/픽스처/baseURL 을 태우는 실제 부팅 테스트로. **비어 있으면 planner 가 로그인 뒤 화면을 못 본다** | 문서 planner 절 |
| 6 | `.gitignore` 에 `.playwright-mcp/` 추가 | #42384 |
| 7 | `.mcp.json` / `.claude/agents/*` 를 커밋할지 결정 (Playwright 업그레이드마다 재생성 → diff 발생) | 문서 "regenerated whenever Playwright is updated" |
| 8 | healer 는 **직렬로만** 돌린다. 병렬 실행 금지 | #39235, coverage 프롬프트 |
| 9 | healer 의 PR 은 **반드시 사람이 본다.** "통과시키는 게 목표" 라는 지시문 + `test.fixme` 자동 부착 때문에, 진짜 회귀를 덮을 수 있다 | healer.agent.md 원문 |
| 10 | POM 이 있으면 `CLAUDE.md`(또는 AGENTS.md)에 규약을 적어 둔다. 에이전트가 POM 을 자동으로 쓰진 않는다 | #37735, Weese 후기 |
| 11 | planner 프롬프트에 **"무엇을 검증해야 하는가"를 명시**한다. 안 그러면 URL 만 보는 테스트가 나온다 | Weese 후기 |
| 12 | generator 는 항상 새 파일을 만든다는 전제로 중복 방지 절차를 사람이 건다 | Weese 후기 |

---

## 11. 확인 못 함

- **healer 의 "guardrails" 가 구체적으로 무엇인지** — 문서는 "until guardrails stop the loop" 라고만 적었고, 정의 파일에는 반복 횟수/시간 상한이 **없다**. 호스트 쪽 턴 제한에 의존하는 것으로 보이나 확인 못 함.
- **`init-agents` 가 붙이는 MCP 서버의 정확한 전체 툴 목록과 각 스키마** — `testServerBackendTools` 배열의 실물은 확인하지 못했다. 에이전트 정의 파일의 허용목록으로만 역추적함.
- **1.57~1.63 사이 test agents 에 실제로 어떤 기능 변화가 있었는지** — 릴리스 노트에 항목이 없다. 커밋 로그 전수 확인 안 함.
- **`--no-mcp` 플래그** — PR [#38707](https://github.com/microsoft/playwright/pull/38707) ("add --no-mcp flag to init-agents command for enterprise environ…") 은 closed 인데 머지 여부를 확인 못 했다. 현재 `program.ts` 에는 해당 옵션이 **없다** (미머지로 보임).
- **공식 비용 가이드** — 없다고 결론 냈으나, playwright.dev 의 test-agents 페이지 외 다른 페이지(예: MCP 문서)에 비용 언급이 있는지는 전수 확인 안 함.
- **`--loop=copilot` 의 GitHub Copilot Coding Agent 쪽 설정 절차 실물** — `init-agents` 가 콘솔에 JSON 을 뱉고 "GitHub > Settings > Copilot > Coding agent > MCP configuration" 에 붙이라고 하는 수동 단계까지만 확인. 실제 UI 와 권한 요구사항은 확인 못 함.
- **한국어권 실사용 후기** — 검색하지 않았다.
- **heymoa 스택(Next.js + 소켓/음성)에서의 동작** — 실제로 돌려보지 않았다. 특히 실시간 음성 화면에서 접근성 트리가 쓸 만한지는 미검증.

---

## 출처

1차 (공식):
- [Playwright Test Agents 문서](https://playwright.dev/docs/test-agents) / [소스 마크다운](https://github.com/microsoft/playwright/blob/main/docs/src/test-agents-js.md)
- [릴리스 노트 1.56](https://github.com/microsoft/playwright/blob/main/docs/src/release-notes-js.md)
- [planner.agent.md](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-planner.agent.md) · [generator.agent.md](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-generator.agent.md) · [healer.agent.md](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-healer.agent.md)
- [coverage.prompt.md](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-coverage.prompt.md)
- [generateAgents.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/generateAgents.ts) · [program.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/program.ts) · [seed.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/mcp/test/seed.ts)
- [init-agents.spec.ts](https://github.com/microsoft/playwright/blob/main/tests/mcp/init-agents.spec.ts)
- [playwright-mcp README](https://github.com/microsoft/playwright-mcp/blob/main/README.md)
- 이슈: [#37735](https://github.com/microsoft/playwright/issues/37735) [#37749](https://github.com/microsoft/playwright/issues/37749) [#38109](https://github.com/microsoft/playwright/issues/38109) [#38610](https://github.com/microsoft/playwright/issues/38610) [#38703](https://github.com/microsoft/playwright/issues/38703) [#38759](https://github.com/microsoft/playwright/issues/38759) [#39235](https://github.com/microsoft/playwright/issues/39235) [#39955](https://github.com/microsoft/playwright/issues/39955) [#40560](https://github.com/microsoft/playwright/issues/40560) [#42384](https://github.com/microsoft/playwright/issues/42384) [#42743](https://github.com/microsoft/playwright/issues/42743) · PR [#42245](https://github.com/microsoft/playwright/pull/42245)

2차 (블로그, §9·§7 실측치):
- [Ben Weese — Adding Playwright Agents: Lessons from the Deep Trenches](https://dev.to/ben_weese/building-playwright-agents-lessons-from-the-deep-trenches-3mk7)
- [Debbie O'Brien — Fixing failing tests automatically with Playwright's new healer agent](https://dev.to/debs_obrien/fixing-failing-tests-automatically-with-playwrights-new-healer-agent-13ck)
