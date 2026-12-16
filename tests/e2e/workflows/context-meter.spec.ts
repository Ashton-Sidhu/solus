import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`
const METER = `${ACTIVE_TAB} [data-testid="context-meter-trigger"]`

async function sendAsTaskLead(page: Page, conversation: ConversationPage, prompt: string) {
  await conversation.typeAndSend('A loose session in the project')
  await conversation.waitForResponse()
  await page.keyboard.press('ControlOrMeta+t')
  await expect(page.getByRole('dialog', { name: 'Task' })).toBeVisible({ timeout: 5000 })
  await conversation.typeAndSend(prompt)
  await conversation.waitForResponse()
}


test.describe('Context usage meter', () => {
  test('a loose session shows no meter', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('Report tokens __MOCK_USAGE__')
    await conversation.waitForResponse()

    await expect(page.locator(METER)).toHaveCount(0)
  })

  test('a task lead says usage is not reported before any arrives', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await sendAsTaskLead(page, conversation, 'A lead prompt without usage')

    const meter = page.locator(METER)
    await expect(meter).toBeVisible({ timeout: 5000 })
    await expect(meter).toHaveAccessibleName('Context usage not reported yet')
  })

  test('clicking the meter opens a detail popover with the token breakdown', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await sendAsTaskLead(page, conversation, 'Open details __MOCK_USAGE__')

    await expect(page.locator(METER)).toHaveAccessibleName('30% of context used')
    await page.locator(METER).click()

    const popover = page.locator(`${ACTIVE_TAB} [data-testid="context-meter-popover"]`)
    await expect(popover).toBeVisible()
    await expect(popover).toContainText('30%')
    await expect(popover).toContainText('50,000')
    await expect(popover).toContainText('10,000')
    await expect(popover).toContainText('This run')
    await expect(popover).toContainText('1,200')

    await page.keyboard.press('Escape')
    await expect(popover).toBeHidden()
  })
})
