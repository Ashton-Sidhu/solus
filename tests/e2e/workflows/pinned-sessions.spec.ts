import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'

const ACTIVE_SHELL = '.workspace-shell'

test.describe('Pinned sessions', () => {
  test('star action in the session action row pins the active session into the sidebar', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('Pin this session please')
    await conversation.waitForResponse()
    await app.waitForWorkspace()

    const pinBtn = page.locator(`${ACTIVE_SHELL} [data-session-action="pin"]`).first()
    await expect(pinBtn).toBeVisible()

    await pinBtn.click()

    const pinnedItem = page.locator(`${ACTIVE_SHELL} .pinned-item`).first()
    await expect(pinnedItem).toBeVisible({ timeout: 3000 })
    await expect(pinnedItem).toContainText('Pin this session please')

    await expect(pinBtn).toHaveAttribute('aria-pressed', 'true')

    await page.keyboard.press('Alt+Shift+x')
    await expect(page.locator(`${ACTIVE_SHELL} .pinned-item`)).toHaveCount(0)
  })

  test('pinning via the Alt+Shift+X hotkey toggles the pin', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('Hotkey pin target')
    await conversation.waitForResponse()
    await app.waitForWorkspace()

    await page.keyboard.press('Alt+Shift+x')
    const pinnedItem = page.locator(`${ACTIVE_SHELL} .pinned-item`).first()
    await expect(pinnedItem).toBeVisible({ timeout: 3000 })

    await page.keyboard.press('Alt+Shift+x')
    await expect(page.locator(`${ACTIVE_SHELL} .pinned-item`)).toHaveCount(0)
  })

  test('clicking a pinned row focuses the already-open session tab', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('Focus me from the pin')
    await conversation.waitForResponse()
    await app.waitForWorkspace()

    await page.locator(`${ACTIVE_SHELL} [data-session-action="pin"]`).first().click()
    const pinnedItem = page.locator(`${ACTIVE_SHELL} .pinned-item`).first()
    await expect(pinnedItem).toBeVisible({ timeout: 3000 })

    await page.keyboard.press('ControlOrMeta+t')
    await expect(async () => {
      expect(await app.getTabCount()).toBe(2)
    }).toPass({ timeout: 3000 })

    await pinnedItem.click()
    await expect(pinnedItem).toHaveAttribute('data-active', 'true', { timeout: 3000 })
    expect(await app.getTabCount()).toBe(2)

    await page.keyboard.press('Alt+Shift+x')
    await expect(page.locator(`${ACTIVE_SHELL} .pinned-item`)).toHaveCount(0)
  })
})
