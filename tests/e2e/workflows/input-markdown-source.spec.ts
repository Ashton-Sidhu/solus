import { test, expect } from "../fixtures/electron-app";
import { AppPage } from "../helpers/app.page";

const ACTIVE_SHELL = ".workspace-shell";
const INPUT_EDITOR = `${ACTIVE_SHELL} [data-testid="message-input"] .cm-content`;

async function clearInput(page: import("@playwright/test").Page) {
  const input = page.locator(INPUT_EDITOR);
  await input.click();
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+A" : "Control+A",
  );
  await page.keyboard.press("Backspace");
  return input;
}

test.describe("Source-first markdown input", () => {
  test("Shift+Enter continues a bullet list", { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page);
    await app.waitForAppReady();
    const input = await clearInput(page);

    await page.keyboard.type("- first");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("second");

    expect(await input.evaluate((element) => element.innerText)).toBe(
      "- first\n- second",
    );
  });

  test("backspace removes one code-fence character, not a rich code block", { tag: '@ci' }, async ({
    page,
  }) => {
    const app = new AppPage(page);
    await app.waitForAppReady();
    const input = await clearInput(page);

    await page.keyboard.type("```js");
    await page.keyboard.press("Backspace");

    await expect(input).toHaveText("```j");
  });

  test("renders a file token as a chip and reveals its source on Backspace", { tag: '@ci' }, async ({
    page,
  }) => {
    const app = new AppPage(page);
    await app.waitForAppReady();
    const input = await clearInput(page);

    await page.keyboard.type("@src/main/index.ts ");
    const chip = input.locator('[data-reference-kind="file"]');
    await expect(chip).toBeVisible();

    await page.keyboard.press("Backspace");

    await expect(chip).not.toBeVisible();
    await expect(input).toHaveText("@src/main/index.ts");
  });
});
