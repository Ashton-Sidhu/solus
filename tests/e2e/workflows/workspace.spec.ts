import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'
import { WorkspacePage } from '../helpers/workspace.page'

test.describe('Workspace page', () => {
  test('shows "Nothing here yet." empty state when the mock backend has no artifacts', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const workspace = new WorkspacePage(page)
    await app.waitForAppReady()

    await workspace.open()
    await workspace.waitForOpen()

    await expect(workspace.emptyTitle()).toBeVisible()
    await expect(workspace.emptyTitle()).toHaveText('Nothing here yet.')
  })

  test('closes via Escape key', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const workspace = new WorkspacePage(page)
    await app.waitForAppReady()

    await workspace.open()
    await workspace.waitForOpen()
    await workspace.close()
    await workspace.waitForClosed()

    expect(await workspace.isOpen()).toBe(false)
  })

  test('is global: project is a filter that starts on All projects', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const workspace = new WorkspacePage(page)
    await app.waitForAppReady()

    await workspace.open()
    await workspace.waitForOpen()

    await workspace.filtersMenu().click()
    await page.getByRole('menuitem', { name: /^Project/ }).click()
    await expect(page.getByRole('menuitemradio', { name: /All projects/ })).toBeVisible()
  })

  test('leaves plans with their sessions', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const workspace = new WorkspacePage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')
    await page.getByTestId('document-card').first().waitFor({ state: 'visible', timeout: 10_000 })
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await page.getByTestId('plan-card').first().waitFor({ state: 'visible', timeout: 10_000 })

    await workspace.open()
    await workspace.waitForOpen()
    await expect(workspace.items()).toHaveCount(1)
  })

  test('previews the artifact the pointer rests on, and nothing before it rests', { tag: '@ci' }, async ({ page, electronApp }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const workspace = new WorkspacePage(page)
    await app.waitForAppReady()

    await electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1600, 1000)
    })

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')
    await page.getByTestId('document-card').first().waitFor({ state: 'visible', timeout: 10_000 })

    await workspace.open()
    await workspace.waitForOpen()
    await expect(workspace.items().first()).toBeVisible({ timeout: 5_000 })

    await page.mouse.move(4, 4)
    await expect(workspace.peek()).toHaveCount(0)

    await workspace.items().first().hover()
    const peek = workspace.peek()
    await expect(peek).toBeVisible({ timeout: 5_000 })
    await expect(peek).toContainText('This is a test document created by the mock agent.', {
      timeout: 5_000,
    })
    await expect(peek).toContainText('⏎ open')
  })

  test('peeking never moves the ledger selection', async ({ page, electronApp }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const workspace = new WorkspacePage(page)
    await app.waitForAppReady()

    await electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1600, 1000)
    })

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')
    await page.getByTestId('document-card').first().waitFor({ state: 'visible', timeout: 10_000 })
    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a second brief')
    await expect(page.getByTestId('document-card')).toHaveCount(2, { timeout: 10_000 })

    await workspace.open()
    await workspace.waitForOpen()
    const rows = workspace.items()
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toHaveAttribute('aria-selected', 'true')

    await rows.nth(1).hover()
    await expect(workspace.peek()).toBeVisible({ timeout: 5_000 })
    await expect(rows.first()).toHaveAttribute('aria-selected', 'true')
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'false')
  })

  test('can be toggled closed and reopened via the keyboard shortcut', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const workspace = new WorkspacePage(page)
    await app.waitForAppReady()

    await workspace.open()
    await workspace.waitForOpen()
    expect(await workspace.isOpen()).toBe(true)

    await workspace.open()
    await workspace.waitForClosed()
    expect(await workspace.isOpen()).toBe(false)

    await workspace.open()
    await workspace.waitForOpen()
    expect(await workspace.isOpen()).toBe(true)
  })
})
