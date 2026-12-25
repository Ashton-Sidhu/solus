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

  async clickToolbarLink() {
    await this.page.locator('.doc-shell-toolbar').getByRole('button', { name: 'Link' }).click()
  }

  async submitLink(url: string) {
    const input = this.page.getByRole('textbox', { name: 'Link URL' })
    await input.fill(url)
    await input.press('Enter')
  }
}
