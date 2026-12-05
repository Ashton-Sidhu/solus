import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'

const ACTIVE_SHELL = '.workspace-shell'



test.describe('Grouped sidebar — breadcrumb hierarchy', () => {
  async function cycleToGrouped(page: Page) {
    const crumb = page.locator(`${ACTIVE_SHELL} .crumb-header`).first()
    for (let i = 0; i < 3; i++) {
      if (await crumb.isVisible().catch(() => false)) return
      await page.keyboard.press('Alt+Shift+u')
      await page.waitForTimeout(120)
    }
    await expect(crumb).toBeVisible({ timeout: 3000 })
  }

  test('groups sessions under a project › branch breadcrumb instead of indentation', async ({
    page,
  }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('Group me under a breadcrumb')
    await conversation.waitForResponse()
    await app.waitForWorkspace()

    await cycleToGrouped(page)

    const crumb = page.locator(`${ACTIVE_SHELL} .crumb-header`).first()
    await expect(crumb.locator('.crumb-project')).not.toBeEmpty()
    await expect(crumb.locator('.crumb-sep')).toBeVisible()

    await expect(page.locator('.grouped-branches-container')).toHaveCount(0)
    await expect(page.locator('.grouped-sessions-container')).toHaveCount(0)

    await expect(
      page.locator(`${ACTIVE_SHELL} .session-item.compact-item`).first(),
    ).toBeVisible()
  })

  test('clicking the breadcrumb collapses and expands its sessions', async ({
    page,
  }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('Collapse me')
    await conversation.waitForResponse()
    await app.waitForWorkspace()

    await cycleToGrouped(page)

    const crumb = page.locator(`${ACTIVE_SHELL} .crumb-header`).first()
    const cards = page.locator(`${ACTIVE_SHELL} .session-item.compact-item`)
    await expect(cards.first()).toBeVisible()

    await crumb.click()
    await expect(cards).toHaveCount(0)

    await crumb.click()
    await expect(cards.first()).toBeVisible()
  })
})
