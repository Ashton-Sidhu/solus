import type { Page } from '@playwright/test'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`

export class PlanPage {
  constructor(readonly page: Page) {}

  async waitForPlanCard(timeout = 10_000) {
    await this.page.locator(`${ACTIVE_TAB} [data-plan-tool-use-id]`).waitFor({ state: 'visible', timeout })
  }

  async clickExpand() {
    await this.page.getByTestId('plan-expand-button').first().click()
  }

  async openFromCard() {
    await this.waitForPlanCard()
    await this.clickExpand()
    await this.waitForModal()
  }

  async waitForModal(timeout = 8_000) {
    await this.page.getByTestId('plan-modal').waitFor({ state: 'visible', timeout })
  }

  async isModalVisible(): Promise<boolean> {
    return this.page.getByTestId('plan-modal').isVisible()
  }

  async closeModal() {
    await this.page.getByTestId('plan-modal-close').click()
  }

  async isToolbarVisible(): Promise<boolean> {
    return this.page.locator('.doc-shell-toolbar').isVisible()
  }

  async clickToolbarLink() {
    await this.page.locator('.doc-shell-toolbar').getByRole('button', { name: 'Link' }).click()
  }

  async isLinkPopoverVisible(): Promise<boolean> {
    return this.page.getByRole('textbox', { name: 'Link URL' }).isVisible()
  }

  async submitLink(url: string) {
    const input = this.page.getByRole('textbox', { name: 'Link URL' })
    await input.fill(url)
    await input.press('Enter')
  }

  async isActionBarVisible(): Promise<boolean> {
    return this.page.locator('.plan-action-bar-sleeve').isVisible()
  }

  async isEditorVisible(): Promise<boolean> {
    return this.page.locator('[aria-label="Plan document"]').isVisible()
  }


  async typeComment(text: string) {
    const input = this.page.getByTestId('plan-action-comment')
    await input.click()
    await input.fill(text)
  }

  async clickReject() {
    await this.page.getByTestId('plan-action-reject').first().click()
  }

  async clickRevise() {
    await this.page.getByTestId('plan-action-revise').first().click()
  }

  async clickYes() {
    await this.page.getByTestId('plan-action-yes').first().click()
  }

  async clickYesAuto() {
    await this.page.getByTestId('plan-action-yes-auto').first().click()
  }

  async isReviseDisabled(): Promise<boolean> {
    return this.page.getByTestId('plan-action-revise').first().isDisabled()
  }

  async clickWorktreeToggle() {
    await this.page.getByTestId('plan-action-worktree').first().click()
  }

  async isWorktreeActive(): Promise<boolean> {
    const btn = this.page.getByTestId('plan-action-worktree').first()
    return (await btn.getAttribute('aria-pressed')) === 'true'
  }

  async isWorktreeToggleVisible(): Promise<boolean> {
    return this.page.getByTestId('plan-action-worktree').isVisible()
  }

  async waitForNewUserMessage(currentCount: number, timeout = 10_000) {
    await this.page.waitForFunction(
      ({ selector, expected }: { selector: string; expected: number }) =>
        document.querySelectorAll(selector).length > expected,
      { selector: `${ACTIVE_TAB} [data-testid="user-message"]`, expected: currentCount },
      { timeout },
    )
  }

  async getUserMessageCount(): Promise<number> {
    return this.page.locator(`${ACTIVE_TAB} [data-testid="user-message"]`).count()
  }
}
