import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'
import { PlanPage } from '../helpers/plan.page'
import { PanePage } from '../helpers/pane.page'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`


test.describe('Two-pane layout', () => {
  test('split-chat shortcut toggles the secondary chat pane', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()
    const editorPage = page
    const pane = new PanePage(page)

    await editorPage.getByTitle('New split chat (⌥⇧/)').click()
    await pane.waitForSecondaryPane()

    const primaryChrome = editorPage.locator(
      `${ACTIVE_SHELL} .tab-bar-row`,
    )
    const secondaryChrome = editorPage.locator(
      `${ACTIVE_SHELL} .secondary-pane-wrap .split-chat-chrome`,
    )
    await expect(
      secondaryChrome.getByRole('navigation', { name: 'Location' }),
    ).toBeVisible()
    const primaryInputCard = editorPage.locator(
      `${ACTIVE_SHELL} .input-dock:not(.mode-hidden) > div`,
    )
    const secondaryInputCard = editorPage.locator(
      `${ACTIVE_SHELL} .secondary-pane-wrap .split-input-dock > div`,
    )
    await expect(async () => {
      const [
        primaryChromeBox,
        secondaryChromeBox,
        primaryInputBox,
        secondaryInputBox,
      ] = await Promise.all([
        primaryChrome.boundingBox(),
        secondaryChrome.boundingBox(),
        primaryInputCard.boundingBox(),
        secondaryInputCard.boundingBox(),
      ])
      expect(primaryChromeBox).not.toBeNull()
      expect(secondaryChromeBox).not.toBeNull()
      expect(primaryInputBox).not.toBeNull()
      expect(secondaryInputBox).not.toBeNull()
      expect(secondaryChromeBox!.y).toBeCloseTo(primaryChromeBox!.y, 0)
      expect(secondaryChromeBox!.height).toBeCloseTo(primaryChromeBox!.height, 0)
      expect(secondaryInputBox!.y + secondaryInputBox!.height).toBeCloseTo(
        primaryInputBox!.y + primaryInputBox!.height,
        0,
      )
    }).toPass()

    await editorPage.keyboard.press('Alt+Shift+Slash')
    await expect(
      editorPage.locator(`${ACTIVE_SHELL} .secondary-pane-wrap`),
    ).toBeHidden({ timeout: 3_000 })

    await editorPage.keyboard.press('Alt+Shift+Slash')
    await pane.waitForSecondaryPane()
  })

  test('plan defaults to primary pane (replaces conversation)', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const planPage = new PlanPage(page)
    await app.waitForAppReady()

    await page.keyboard.press('Alt+Shift+Tab')
    await expect(page.locator(`${ACTIVE_SHELL} button`).filter({ hasText: 'Plan' }).first()).toBeVisible()
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await planPage.openFromCard()

    await expect(page.getByTestId('plan-modal')).toBeVisible()
    await expect(page.locator(`${ACTIVE_TAB}`).first()).toBeHidden({ timeout: 3_000 })
  })

  test('open in split moves plan to whichever pane it is not in', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const planPage = new PlanPage(page)
    const pane = new PanePage(page)
    await app.waitForAppReady()

    await page.keyboard.press('Alt+Shift+Tab')
    await expect(page.locator(`${ACTIVE_SHELL} button`).filter({ hasText: 'Plan' }).first()).toBeVisible()
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await planPage.openFromCard()

    await expect(page.getByLabel('On this page')).toHaveClass(/doc-outline--open/)

    await pane.openInSplit()
    await pane.waitForSecondaryPane()

    await expect(page.getByTestId('plan-modal')).toBeVisible()
    await expect(page.getByLabel('On this page')).not.toHaveClass(/doc-outline--open/)
    await expect(pane.isConversationVisible()).resolves.toBe(true)

    await expect(pane.isInputDockVisible()).resolves.toBe(true)

    await pane.openInSplit()
    await expect(page.locator(`${ACTIVE_SHELL} .secondary-pane-wrap`)).toBeHidden({ timeout: 3_000 })
    await expect(page.getByTestId('plan-modal')).toBeVisible()
    await expect(page.getByLabel('On this page')).toHaveClass(/doc-outline--open/)
    await expect(page.locator(`${ACTIVE_TAB}`).first()).toBeHidden({ timeout: 3_000 })
  })

  test('document opened in split shows conversation and doc side by side', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const pane = new PanePage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')
    const documentCard = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await documentCard.waitFor({ state: 'visible', timeout: 10_000 })
    await documentCard.click()
    await expect(page.getByTestId('document-modal')).toBeVisible({ timeout: 5_000 })

    await pane.openInSplit()
    await pane.waitForSecondaryPane()

    await expect(page.getByTestId('document-modal')).toBeVisible()
    await expect(pane.isConversationVisible()).resolves.toBe(true)
    await expect(pane.isInputDockVisible()).resolves.toBe(true)
  })

  test('closing secondary artifact returns to conversation-only layout', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const planPage = new PlanPage(page)
    const pane = new PanePage(page)
    await app.waitForAppReady()

    await page.keyboard.press('Alt+Shift+Tab')
    await expect(page.locator(`${ACTIVE_SHELL} button`).filter({ hasText: 'Plan' }).first()).toBeVisible()
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await planPage.openFromCard()

    await pane.openInSplit()
    await pane.waitForSecondaryPane()

    await page.getByTestId('plan-modal-close').click()

    await expect(page.getByTestId('plan-modal')).toBeHidden({ timeout: 3_000 })
    await expect(pane.isSecondaryPaneVisible()).resolves.toBe(false)
    await expect(pane.isConversationVisible()).resolves.toBe(true)
  })

  test('plan in secondary survives switching away and back', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const planPage = new PlanPage(page)
    const pane = new PanePage(page)
    await app.waitForAppReady()

    await page.keyboard.press('Alt+Shift+Tab')
    await expect(page.locator(`${ACTIVE_SHELL} button`).filter({ hasText: 'Plan' }).first()).toBeVisible()
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await planPage.openFromCard()

    await pane.openInSplit()
    await pane.waitForSecondaryPane()
    await expect(page.getByTestId('plan-modal')).toBeVisible()

    await app.openNewTab()
    await expect(async () => {
      expect(await app.getTabCount()).toBe(2)
    }).toPass({ timeout: 3_000 })

    await expect(page.getByTestId('plan-modal')).toBeVisible()

    await app.switchToTab(0)
    await expect(page.getByTestId('plan-modal')).toBeVisible()
  })

  test('opening a second artifact replaces the split one in place (R3)', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const planPage = new PlanPage(page)
    const pane = new PanePage(page)
    await app.waitForAppReady()

    await page.keyboard.press('Alt+Shift+Tab')
    await expect(page.locator(`${ACTIVE_SHELL} button`).filter({ hasText: 'Plan' }).first()).toBeVisible()
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await planPage.openFromCard()

    await pane.openInSplit()
    await pane.waitForSecondaryPane()
    await expect(page.getByTestId('plan-modal')).toBeVisible()

    await conversation.typeAndSend('__MOCK_DOCUMENT__ write a project brief')
    const documentCard = page.locator(`${ACTIVE_TAB} [data-testid="document-card"]`)
    await documentCard.waitFor({ state: 'visible', timeout: 10_000 })
    await documentCard.click()

    await expect(page.getByTestId('document-modal')).toBeVisible({ timeout: 5_000 })
    await expect(page.getByTestId('plan-modal')).toBeHidden()
    await expect(pane.isConversationVisible()).resolves.toBe(true)
    await expect(pane.isSecondaryPaneVisible()).resolves.toBe(true)
  })

  test('file editor shares the secondary slot and closes back to conversation (R2 + P1)', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const planPage = new PlanPage(page)
    const pane = new PanePage(page)
    await app.waitForAppReady()

    await page.keyboard.press('Alt+Shift+Tab')
    await expect(page.locator(`${ACTIVE_SHELL} button`).filter({ hasText: 'Plan' }).first()).toBeVisible()
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await planPage.openFromCard()

    await pane.openInSplit()
    await pane.waitForSecondaryPane()
    await expect(page.getByTestId('plan-modal')).toBeVisible()

    await pane.triggerFilePreview()
    await expect(page.getByTestId('plan-modal')).toBeHidden({ timeout: 3_000 })
    await expect(pane.isSecondaryPaneVisible()).resolves.toBe(true)

    await pane.closeFilesPane()
    await expect(pane.isSecondaryPaneVisible()).resolves.toBe(false)
    await expect(page.getByTestId('plan-modal')).toBeHidden()
    await expect(pane.isConversationVisible()).resolves.toBe(true)
  })

  test('split toggle relabels to "Move to main pane" from the secondary pane', async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    const planPage = new PlanPage(page)
    const pane = new PanePage(page)
    await app.waitForAppReady()

    await page.keyboard.press('Alt+Shift+Tab')
    await expect(page.locator(`${ACTIVE_SHELL} button`).filter({ hasText: 'Plan' }).first()).toBeVisible()
    await conversation.typeAndSend('__MOCK_PLAN__ create a migration plan')
    await planPage.openFromCard()

    await expect(pane.toggleLabel()).resolves.toBe('Open in split')
    await pane.openInSplit()
    await pane.waitForSecondaryPane()
    await expect(pane.toggleLabel()).resolves.toBe('Move to main pane')
  })
})
