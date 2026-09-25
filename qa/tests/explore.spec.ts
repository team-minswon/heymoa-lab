import { test } from "@playwright/test";
import { writeFileSync } from "node:fs";
// 탐색용: QA_PATH 를 열고 접근성 트리를 떠 둡니다. 시나리오를 쓰기 전에 실제 라벨을 봅니다.
test.use({ storageState: process.env.QA_STATE_A });
test("X1 탐색", async ({ page }) => {
  await page.goto(process.env.QA_PATH ?? "/");
  await page.waitForLoadState("networkidle");
  writeFileSync(`${process.env.QA_RUN_DIR}/explore.aria.yml`, `# ${page.url()}\n` + (await page.locator("body").ariaSnapshot()));
});
