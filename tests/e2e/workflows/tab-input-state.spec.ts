import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'

const ACTIVE_SHELL = '.workspace-shell'
const INPUT_EDITOR = `${ACTIVE_SHELL} [data-testid="message-input"] .cm-line`

async function setInput(page: import('@playwright/test').Page, text: string) {
  const input = page.locator(INPUT_EDITOR)
  await input.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
  await page.keyboard.press('Backspace')
  await page.keyboard.type(text)
}

test.describe('Per-tab input state', () => {
  test('each tab keeps its own draft and switching restores it', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()

    await expect(page.getByTestId('tab-item')).toHaveCount(1)
    await app.openNewTab()
    await expect(page.getByTestId('tab-item')).toHaveCount(2)

    await app.switchToTab(0)
    await expect(
      page.locator(`${ACTIVE_SHELL} [data-testid="message-input"] .cm-placeholder`),
    ).toBeVisible()
    await setInput(page, 'draft for tab one')
    await expect(page.locator(INPUT_EDITOR)).toHaveText('draft for tab one')

    await app.switchToTab(1)
    await expect(
      page.locator(`${ACTIVE_SHELL} [data-testid="message-input"] .cm-placeholder`),
    ).toBeVisible()
    await setInput(page, 'draft for tab two')
    await expect(page.locator(INPUT_EDITOR)).toHaveText('draft for tab two')

    await app.switchToTab(0)
    await expect(page.locator(INPUT_EDITOR)).toHaveText('draft for tab one')

    await app.switchToTab(1)
    await expect(page.locator(INPUT_EDITOR)).toHaveText('draft for tab two')
  })

  test('switching restores identical drafts in different tabs', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()

    await expect(page.getByTestId('tab-item')).toHaveCount(1)
    await app.openNewTab()
    await expect(page.getByTestId('tab-item')).toHaveCount(2)

    await app.switchToTab(0)
    await setInput(page, 'same draft')
    await expect(page.locator(INPUT_EDITOR)).toHaveText('same draft')

    await app.switchToTab(1)
    await setInput(page, 'same draft')
    await expect(page.locator(INPUT_EDITOR)).toHaveText('same draft')

    await app.switchToTab(0)
    await expect(page.locator(INPUT_EDITOR)).toHaveText('same draft')

    await app.switchToTab(1)
    await expect(page.locator(INPUT_EDITOR)).toHaveText('same draft')
  })
})
