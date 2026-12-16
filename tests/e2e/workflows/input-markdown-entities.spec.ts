import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`
const INPUT_EDITOR = `${ACTIVE_SHELL} [data-testid="message-input"] .cm-content`
const USER_MESSAGE = `${ACTIVE_TAB} [data-testid="user-message"]`

async function typeAndSend(page: import('@playwright/test').Page, text: string) {
  const input = page.locator(INPUT_EDITOR)
  await input.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

test.describe('Input markdown entity serialization', () => {
  test('keeps inline-code markdown and following prose as literal text', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()

    const input = page.locator(INPUT_EDITOR)
    await input.click()
    await page.keyboard.type('before `code` rest')

    await expect(input.locator('code')).toHaveCount(0)
    await expect(input).toHaveText('before `code` rest')
  })

  test('keeps literal entities inside inline code when sending', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()

    await typeAndSend(page, '`a &lt; b`')

    const message = page.locator(USER_MESSAGE).first()
    await expect(message.locator('code')).toHaveText('a &lt; b')
  })

  test('preserves literal angle brackets in prose', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()

    await typeAndSend(page, 'a < b')

    await expect(page.locator(USER_MESSAGE).first()).toContainText('a < b')
  })
})
