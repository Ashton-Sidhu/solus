import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'

const DIALOG = '#open-project[role="dialog"]'
const TITLE = `${DIALOG} #open-project-title`
const OPTION = `${DIALOG} [role="option"]`
const PRIMARY = `${DIALOG} footer button:last-of-type`
const CHIP = `${DIALOG} header button[aria-label^="Run on"]`


async function openFlow(page: import('@playwright/test').Page) {
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('solus:open-project')),
  )
  await page.locator(DIALOG).waitFor({ state: 'visible', timeout: 5000 })
  await page.locator(OPTION).first().waitFor({ state: 'visible', timeout: 5000 })
}

async function chooseAction(page: import('@playwright/test').Page, label: string) {
  await page.locator(OPTION).filter({ hasText: label }).first().click()
}

test.describe('Open project flow', () => {
  test('one connected machine opens the project actions without a machine picker', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)

    await expect(page.locator(TITLE)).toHaveText('Open project')
    await expect(page.locator(OPTION).filter({ hasText: 'Open an existing folder' })).toBeVisible()
    await expect(page.locator(CHIP)).toBeHidden()

    await chooseAction(page, 'Clone from a URL')

    await expect(page.locator(TITLE)).toHaveText('Clone from a URL')
    await expect(page.locator(`${DIALOG} input[aria-label="Repository URL"]`)).toBeVisible()
    await expect(page.locator(CHIP)).toBeHidden()

    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('Escape steps back to home before it dismisses the flow', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)

    await chooseAction(page, 'Clone from a URL')
    await expect(page.locator(TITLE)).toHaveText('Clone from a URL')

    await page.keyboard.press('Escape')
    await expect(page.locator(TITLE)).toHaveText('Open project')
    await expect(page.locator(DIALOG)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('the primary action stays disabled until there is something to clone, then names the folder it lands in', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)
    await chooseAction(page, 'Clone from a URL')

    const primary = page.locator(PRIMARY)
    await expect(primary).toBeDisabled()

    await page.locator(`${DIALOG} input[aria-label="Repository URL"]`).fill('solus-sh/solus')

    await expect(primary).toBeEnabled()
    await expect(page.locator(`${DIALOG} footer`)).toContainText('/solus')
    await expect(page.locator(DIALOG)).toContainText('Clones onto')
    await expect(primary).toContainText('Clone')

    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('opening a folder hands off to the directory picker, and Escape returns home', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)

    await chooseAction(page, 'Open an existing folder')

    await expect(page.locator('#directory-picker[role="dialog"]')).toBeVisible()
    await expect(page.locator(DIALOG)).toBeHidden()

    await page.keyboard.press('Escape')
    await expect(page.locator('#directory-picker[role="dialog"]')).toBeHidden()
    await expect(page.locator(DIALOG)).toBeVisible()
    await expect(page.locator(TITLE)).toHaveText('Open project')

    await page.keyboard.press('Escape')
  })

  test('the clone destination field reuses the directory picker and cancelling returns to the clone', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)
    await chooseAction(page, 'Clone from a URL')
    await page.locator(`${DIALOG} input[aria-label="Repository URL"]`).fill('solus-sh/solus')

    await page.locator(`${DIALOG} button`, { hasText: 'Choose…' }).click()

    await expect(page.locator('#directory-picker[role="dialog"]')).toBeVisible()
    await expect(page.locator(DIALOG)).toBeHidden()

    await page.keyboard.press('Escape')

    await expect(page.locator('#directory-picker[role="dialog"]')).toBeHidden()
    await expect(page.locator(DIALOG)).toBeVisible()
    await expect(page.locator(TITLE)).toHaveText('Clone from a URL')
    await expect(page.locator(`${DIALOG} input[aria-label="Repository URL"]`)).toHaveValue('solus-sh/solus')

    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })
})
