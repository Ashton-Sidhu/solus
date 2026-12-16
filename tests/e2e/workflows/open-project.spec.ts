import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'

const DIALOG = '#open-project[role="dialog"]'
const TITLE = `${DIALOG} #open-project-title`
const FIELD = `${DIALOG} input[role="combobox"]`
const SUBMIT = `${DIALOG} footer button:last-of-type`
const CLONE_FOLDER = `${DIALOG} button[aria-label^="Change the clone folder"]`
const PICKER = '#directory-picker[role="dialog"]'
const PLACES = `${PICKER} nav[aria-label="Places"]`

async function openFlow(page: import('@playwright/test').Page) {
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('solus:open-project')),
  )
  await page.locator(DIALOG).waitFor({ state: 'visible', timeout: 5000 })
}

test.describe('Open project flow', () => {
  test('one field takes a folder, a path, or a Git URL, and Escape closes the dialog', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)

    await expect(page.locator(TITLE)).toHaveText('Open project')
    await expect(page.locator(FIELD)).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('a Git URL shows where it clones, and a search does not', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)

    await page.locator(FIELD).fill('no-folder-has-this-name')
    await expect(page.locator(CLONE_FOLDER)).toBeHidden()

    await page.locator(FIELD).fill('https://gitlab.com/solus-sh/example.git')
    await expect(page.locator(SUBMIT)).toHaveText('Clone and open')
    await expect(page.locator(CLONE_FOLDER)).toContainText('example')

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('a new project takes its name from a chosen repository, and Escape returns to the list', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)

    await page.locator(`${DIALOG} footer button`, { hasText: 'New project' }).click()
    await expect(page.locator(TITLE)).toHaveText('New project')
    await expect(page.locator(SUBMIT)).toBeDisabled()

    await page.locator(FIELD).fill('https://gitlab.com/solus-sh/example.git')
    await page.keyboard.press('Enter')
    await expect(page.locator(`${DIALOG} input[aria-label="Project name"]`)).toHaveValue('example')
    await expect(page.locator(FIELD)).toHaveValue('')
    await expect(page.locator(FIELD)).toBeFocused()
    await expect(page.locator(SUBMIT)).toBeEnabled()

    await page.keyboard.press('Backspace')
    await expect(page.locator(SUBMIT)).toBeDisabled()

    await page.keyboard.press('Escape')
    await expect(page.locator(TITLE)).toHaveText('Open project')
  })

  test('Browse folders opens the picker, and Escape returns', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)

    await page.locator(`${DIALOG} footer button`, { hasText: 'Browse folders' }).click()
    await expect(page.locator(PICKER)).toBeVisible()
    await expect(page.locator(DIALOG)).toBeHidden()

    await page.keyboard.press('Escape')
    await expect(page.locator(PICKER)).toBeHidden()
    await expect(page.locator(DIALOG)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('the clone folder comes from the picker, and Escape keeps the URL', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)
    await page.locator(FIELD).fill('https://gitlab.com/solus-sh/example.git')

    await page.locator(CLONE_FOLDER).click()
    await expect(page.locator(PICKER)).toBeVisible()
    await expect(page.locator(PLACES).getByRole('button', { name: 'Git URL' })).toBeHidden()

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeVisible()
    await expect(page.locator(FIELD)).toHaveValue('https://gitlab.com/solus-sh/example.git')

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('a Git URL pasted in the picker filter opens the Git URL section', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openFlow(page)
    await page.locator(`${DIALOG} footer button`, { hasText: 'Browse folders' }).click()
    await page.locator(`${PICKER} [role="option"]`).first().waitFor({ state: 'visible', timeout: 5000 })

    await page.locator(`${PICKER} input[aria-label="Folder path"]`).fill('https://gitlab.com/solus-sh/example.git')

    await expect(page.locator(`${PICKER} input[aria-label="Git URL"]`)).toHaveValue('https://gitlab.com/solus-sh/example.git')
    await expect(page.locator(PLACES).getByRole('button', { name: 'Git URL' })).toHaveAttribute('aria-current', 'page')
    await expect(page.locator(`${PICKER} footer button:last-of-type`)).toHaveText('Clone and open')

    await page.locator(PLACES).getByRole('button', { name: 'Home', exact: true }).click()
    await expect(page.locator(`${PICKER} input[aria-label="Folder path"]`)).toBeVisible()
  })
})
