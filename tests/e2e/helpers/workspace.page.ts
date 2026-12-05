import type { Page, Locator } from '@playwright/test'

const WORKSPACE = '[role="dialog"][aria-label="Workspace"]'

export class WorkspacePage {
  constructor(readonly page: Page) {}

  get dialog(): Locator {
    return this.page.locator(WORKSPACE)
  }

  async open() {
    await this.page.keyboard.press('Alt+Shift+l')
  }

  async close() {
    await this.page.keyboard.press('Escape')
  }

  async waitForOpen(timeout = 5_000) {
    await this.dialog.waitFor({ state: 'visible', timeout })
  }

  async waitForClosed(timeout = 5_000) {
    await this.dialog.waitFor({ state: 'hidden', timeout })
  }

  async isOpen(): Promise<boolean> {
    return this.dialog.isVisible()
  }

  searchInput(): Locator {
    return this.dialog.locator('input[placeholder^="Search"]')
  }

  emptyTitle(): Locator {
    return this.dialog.locator('[data-slot="empty-title"]')
  }

  items(): Locator {
    return this.dialog.locator('[role="option"]')
  }

  deleteButtons(): Locator {
    return this.dialog.getByRole('button', { name: 'Delete document' })
  }

  undoToast(): Locator {
    return this.page.locator('[data-sonner-toast]').filter({ hasText: 'Document deleted' })
  }

  undoToastAction(): Locator {
    return this.undoToast().getByRole('button', { name: 'Undo' })
  }

  newButton(): Locator {
    return this.dialog.getByTestId('workspace-new')
  }

  filtersMenu(): Locator {
    return this.dialog.getByRole('button', { name: /^Filters/ })
  }

  peek(): Locator {
    return this.page.getByTestId('workspace-peek')
  }
}
