import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'
import { WorkspacePage } from '../helpers/workspace.page'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`

test.describe('Agent work tools — create + generating skeleton', () => {
  test('create_work shows a generating skeleton, then swaps in the finished card', async ({ page }) => {
    const conversation = new ConversationPage(page)
    await new AppPage(page).waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT_SLOW__ write a brief')

    const skeleton = page.locator(`${ACTIVE_TAB} [data-testid="work-generating"]`)
    await skeleton.waitFor({ state: 'visible', timeout: 10_000 })

    const card = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await expect(card).toContainText('test document created by the mock agent', { timeout: 8_000 })
    await expect(skeleton).toHaveCount(0, { timeout: 8_000 })
  })

  test('create then update_work revises the same card in place', async ({ page }) => {
    const conversation = new ConversationPage(page)
    await new AppPage(page).waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    const card = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await card.waitFor({ state: 'visible', timeout: 10_000 })
    await expect(card).toContainText('Mock Test Document', { timeout: 5_000 })

    await conversation.typeAndSend('__MOCK_WORK_UPDATE__ tighten it')
    await conversation.waitForResponse()
    await expect(card).toContainText('revised this document in place', { timeout: 6_000 })
    await expect(page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)).toHaveCount(1)
  })
})

test.describe('Agent work tools — live update round-trip', () => {
  test('agent update refreshes the gallery preview in place', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const gallery = new WorkspacePage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    await page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`).waitFor({ state: 'visible', timeout: 10_000 })

    await conversation.typeAndSend('__MOCK_WORK_UPDATE__ tighten it')
    await conversation.waitForResponse()

    await gallery.open()
    await gallery.waitForOpen()
    const item = gallery.items().first()
    await expect(item).toBeVisible({ timeout: 5_000 })
    await expect(item).toContainText('revised this document', { timeout: 5_000 })
  })

  test('delete removes the work and offers undo', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const gallery = new WorkspacePage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    await page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`).waitFor({ state: 'visible', timeout: 10_000 })

    await gallery.open()
    await gallery.waitForOpen()
    await gallery.items().first().hover()

    await gallery.deleteButtons().first().click()
    await expect(gallery.undoToast()).toBeVisible({ timeout: 3_000 })
    await expect(gallery.items()).toHaveCount(0)

    await gallery.undoToastAction().click()
    await expect(gallery.items().first()).toContainText('Mock Test Document')
  })

  test('update_work permission: approve applies the change', async ({ page }) => {
    const conversation = new ConversationPage(page)
    const gallery = new WorkspacePage(page)
    await new AppPage(page).waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    await page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`).waitFor({ state: 'visible', timeout: 10_000 })

    await conversation.typeAndSend('__MOCK_WORK_TOOL_PERMISSION__ revise it')
    const card = page.locator(`${ACTIVE_TAB} [data-testid="permission-card"]`)
    await card.waitFor({ state: 'visible', timeout: 8_000 })
    await card.locator('[data-testid="permission-option"]').first().click()
    await conversation.waitForResponse()

    await gallery.open()
    await gallery.waitForOpen()
    await expect(gallery.items().first()).toContainText('Approved via permission', { timeout: 5_000 })
  })

  test('update_work permission: deny leaves the work unchanged', { tag: '@ci' }, async ({ page }) => {
    const conversation = new ConversationPage(page)
    const gallery = new WorkspacePage(page)
    await new AppPage(page).waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    await page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`).waitFor({ state: 'visible', timeout: 10_000 })

    await conversation.typeAndSend('__MOCK_WORK_TOOL_PERMISSION__ revise it')
    const card = page.locator(`${ACTIVE_TAB} [data-testid="permission-card"]`)
    await card.waitFor({ state: 'visible', timeout: 8_000 })
    await card.locator('[data-testid="permission-option"]').last().click()
    await conversation.waitForResponse()

    await gallery.open()
    await gallery.waitForOpen()
    const item = gallery.items().first()
    await expect(item).toBeVisible({ timeout: 5_000 })
    await expect(item).not.toContainText('Approved via permission')
  })
})

test.describe('Agent work tools — open workspace pane', () => {
  test('a clean open document live-refreshes when the agent updates it', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    const card = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await card.waitFor({ state: 'visible', timeout: 10_000 })
    await card.click()

    const modal = page.getByTestId('document-modal')
    await expect(modal).toBeVisible({ timeout: 5_000 })
    await expect(modal).toContainText('Mock Test Document')

    await conversation.typeAndSend('__MOCK_WORK_UPDATE__ tighten it')
    await expect(modal).toContainText('revised this document in place', { timeout: 6_000 })
    await expect(page.getByTestId('work-refresh')).toHaveCount(0)
  })

  test('a dirty open document shows a refresh banner instead of clobbering edits', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    const card = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await card.waitFor({ state: 'visible', timeout: 10_000 })
    await card.click()

    const modal = page.getByTestId('document-modal')
    await expect(modal).toBeVisible({ timeout: 5_000 })

    const editor = modal.locator('.ProseMirror').first()
    await editor.click()
    await page.keyboard.type(' MY LOCAL EDIT')

    await conversation.typeAndSend('__MOCK_WORK_UPDATE__ tighten it')
    await expect(page.getByTestId('work-refresh')).toBeVisible({ timeout: 6_000 })
    await expect(modal).toContainText('MY LOCAL EDIT')

    await page.getByTestId('work-refresh').click()
    await expect(modal).toContainText('revised this document in place', { timeout: 6_000 })
  })

  test('"View changes" shows the agent\'s revision diff', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ create a brief')
    const card = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await card.waitFor({ state: 'visible', timeout: 10_000 })
    await card.click()
    const modal = page.getByTestId('document-modal')
    await expect(modal).toBeVisible({ timeout: 5_000 })

    await conversation.typeAndSend('__MOCK_WORK_UPDATE__ tighten it')
    const viewChanges = page.getByTestId('view-changes')
    await expect(viewChanges).toBeVisible({ timeout: 6_000 })
    await viewChanges.click()

    await expect(page.locator('.wha-diff-panel')).toBeVisible({ timeout: 3_000 })
    await expect(page.locator('.wha-diff-panel')).toContainText('updated')
  })
})
