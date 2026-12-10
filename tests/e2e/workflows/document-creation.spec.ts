import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'
import { WorkspacePage } from '../helpers/workspace.page'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`

test.describe('Document creation workflow', () => {
  test('document card appears in conversation after __MOCK_DOCUMENT__ prompt', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')

    const documentCard = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await expect(documentCard).toBeVisible({ timeout: 10_000 })

    await expect(documentCard).toContainText('Mock Test Document')
    await expect(documentCard.getByTestId('work-publish-menu')).toHaveCount(0)
  })

  test('opens the document editor from its card and returns to the conversation when closed', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')

    const documentCard = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await documentCard.waitFor({ state: 'visible', timeout: 10_000 })

    await documentCard.click()

    const modal = page.getByTestId('document-modal')
    await expect(modal).toBeVisible({ timeout: 5_000 })

    await expect(modal.locator('[aria-label="Document"]')).toBeVisible()

    await page.getByTestId('document-modal-close').click()
    await expect(modal).toBeHidden({ timeout: 3_000 })
    await expect(documentCard).toBeVisible()
  })
})

test.describe('Workspace page', () => {
  test('shows saved document after document creation', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const gallery = new WorkspacePage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')
    const documentCard = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await documentCard.waitFor({ state: 'visible', timeout: 10_000 })

    await gallery.open()
    await gallery.waitForOpen()

    const items = gallery.items()
    await expect(items.first()).toBeVisible({ timeout: 5_000 })
    await expect(items.first()).toContainText('Mock Test Document')
  })
})
