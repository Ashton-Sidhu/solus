import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'

test.describe('Fork session feature', () => {
  test('context menu closes on backdrop click', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()
    await conversation.typeAndSend('Hi')
    await conversation.waitForResponse()

    const activeTab = page.locator('[data-testid="tab-item"][aria-selected="true"]')
    await activeTab.click({ button: 'right' })
    await expect(page.locator('.tab-ctx-menu')).toBeVisible()

    await page.locator('.tab-ctx-backdrop').click()
    await expect(page.locator('.tab-ctx-menu')).not.toBeVisible()
  })

  test('forking creates a new tab with copied messages and fork message', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()
    await conversation.typeAndSend('Tell me a fact')
    await conversation.waitForResponse()

    const initialTabCount = await app.getTabCount()
    expect(initialTabCount).toBe(1)

    const activeTab = page.locator('[data-testid="tab-item"][aria-selected="true"]')
    await activeTab.click({ button: 'right' })
    await page.locator('.tab-ctx-menu').getByText('Fork Session').click()

    await expect(async () => {
      expect(await app.getTabCount()).toBe(2)
    }).toPass({ timeout: 3000 })

    const forkMessage = page.getByTestId('fork-session-message')
    await expect(forkMessage).toBeVisible({ timeout: 3000 })
  })

  test('forking via keyboard shortcut Alt+F creates a new tab', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()
    await conversation.typeAndSend('ping')
    await conversation.waitForResponse()

    const initialTabCount = await app.getTabCount()

    await page.keyboard.press('Alt+F')

    await expect(async () => {
      expect(await app.getTabCount()).toBe(initialTabCount + 1)
    }).toPass({ timeout: 3000 })
  })

  test('fork message click navigates back to source tab', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()
    await conversation.typeAndSend('Source message')
    await conversation.waitForResponse()

    const sourceTab = page.locator('[data-testid="tab-item"][aria-selected="true"]')
    await sourceTab.click({ button: 'right' })
    await page.locator('.tab-ctx-menu').getByText('Fork Session').click()

    const forkMessage = page.getByTestId('fork-session-message')
    await expect(forkMessage).toBeVisible({ timeout: 3000 })

    await forkMessage.click()

    await expect(async () => {
      const messageVisible = await page.getByTestId('fork-session-message').isVisible()
      expect(messageVisible).toBe(false)
    }).toPass({ timeout: 3000 })
  })
})
