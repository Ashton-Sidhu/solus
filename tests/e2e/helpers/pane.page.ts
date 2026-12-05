import type { Page } from '@playwright/test'

const ACTIVE_SHELL = '.workspace-shell'

export class PanePage {
  constructor(readonly page: Page) {}

  async openInSplit() {
    await this.page.getByTestId('open-in-split').click()
  }

  async isSecondaryPaneVisible(): Promise<boolean> {
    return this.page.locator(`${ACTIVE_SHELL} .secondary-pane-wrap`).isVisible()
  }

  async waitForSecondaryPane(timeout = 5_000) {
    await this.page
      .locator(`${ACTIVE_SHELL} .secondary-pane-wrap`)
      .waitFor({ state: 'visible', timeout })
  }

  async isConversationVisible(): Promise<boolean> {
    return this.page
      .locator(`${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`)
      .first()
      .isVisible()
  }

  async isInputDockVisible(): Promise<boolean> {
    return this.page.locator(`${ACTIVE_SHELL} .input-dock:not(.mode-hidden)`).isVisible()
  }

  async toggleLabel(): Promise<string> {
    return (await this.page.getByTestId('open-in-split').getAttribute('aria-label')) ?? ''
  }

  async triggerFilePreview(path = 'README.md') {
    await this.page.evaluate((p) => {
      window.dispatchEvent(new CustomEvent('solus:preview-file', { detail: { path: p } }))
    }, path)
  }

  async closeFilesPane() {
    await this.page
      .locator(`${ACTIVE_SHELL} button[aria-label="Close files"], ${ACTIVE_SHELL} button[aria-label="Close file editor"]`)
      .click()
  }
}
