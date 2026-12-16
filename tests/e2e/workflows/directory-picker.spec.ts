import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'

const DIALOG = '#directory-picker[role="dialog"]'
const PATH_INPUT = `${DIALOG} input[aria-label="Folder path"]`
const CRUMB = `${DIALOG} nav[aria-label="Path breadcrumbs"] button`
const OPTION = `${DIALOG} [role="option"]`



async function openPicker(page: import('@playwright/test').Page) {
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('solus:open-project', { detail: { source: 'local' } })),
  )
  await page.locator(DIALOG).waitFor({ state: 'visible', timeout: 5000 })
  await page.locator(OPTION).first().waitFor({ state: 'visible', timeout: 5000 })
}

function currentDirectory(page: import('@playwright/test').Page) {
  return page.locator(CRUMB).last().getAttribute('title')
}

async function descendIntoFirstFolder(page: import('@playwright/test').Page) {
  await page.keyboard.press('ArrowDown')
  const selected = page.locator(`${OPTION}[aria-selected="true"]`)
  await expect(selected).toHaveCount(1)
  const folderName = (await selected.innerText()).trim().split('\n')[0]
  await page.keyboard.press('Enter')
  await expect(page.locator(CRUMB).last()).toHaveText(folderName)
  return folderName
}

test.describe('Directory picker typed-path UX', () => {
  test('the trail holds the folder and the input holds only what is typed inside it', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openPicker(page)

    expect(await currentDirectory(page)).toMatch(/\/$/)
    await expect(page.locator(PATH_INPUT)).toHaveValue('')

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('typing a leaf name filters the list by prefix without leaving the folder', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openPicker(page)

    const directory = await currentDirectory(page)
    const firstName = (await page.locator(OPTION).allInnerTexts())
      .map((name) => name.trim().split('\n')[0])
      .find((name) => name !== '..')
    if (!firstName) throw new Error('Expected at least one folder to filter')
    const prefix = firstName.slice(0, 2)
    await page.locator(PATH_INPUT).fill(prefix)
    await expect(page.locator(OPTION).first()).toBeVisible()

    const names = await page.locator(OPTION).allInnerTexts()
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      expect(name.trim().toLowerCase().startsWith(prefix.toLowerCase())).toBe(true)
    }
    expect(await currentDirectory(page)).toBe(directory)

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('a pasted absolute path replaces the trail instead of extending it', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openPicker(page)

    await page.locator(PATH_INPUT).fill('/')

    await expect(page.locator(CRUMB)).toHaveCount(1)
    expect(await currentDirectory(page)).toBe('/')

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('Enter on a highlighted row descends, and the trail follows it', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openPicker(page)

    const folderName = await descendIntoFirstFolder(page)

    expect((await currentDirectory(page))?.endsWith(`${folderName}/`)).toBe(true)

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('Backspace at a boundary walks up a level', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openPicker(page)

    await descendIntoFirstFolder(page)
    const before = await page.locator(CRUMB).count()
    await page.keyboard.press('Backspace')

    await expect(page.locator(CRUMB)).toHaveCount(before - 1)
    expect(await currentDirectory(page)).toMatch(/\/$/)

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('clicking a crumb jumps back to that folder', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openPicker(page)

    await descendIntoFirstFolder(page)
    const crumbs = page.locator(CRUMB)
    const depth = await crumbs.count()
    const target = await crumbs.nth(depth - 2).getAttribute('title')
    await crumbs.nth(depth - 2).click()

    await expect(crumbs).toHaveCount(depth - 1)
    expect(await currentDirectory(page)).toBe(target)

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })

  test('Home is not an artificial root of the host filesystem', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openPicker(page)

    const places = page.locator(`${DIALOG} nav[aria-label="Places"]`)
    await places.getByRole('button', { name: 'Home', exact: true }).click()
    await expect(page.locator(CRUMB).last()).toHaveAttribute('title', '~/')
    await expect(page.locator(DIALOG)).toContainText(/(Repositories|Folders)\s*\d+/)

    await page.keyboard.press('Backspace')
    await expect(page.locator(CRUMB).last()).not.toHaveAttribute('title', '~/')

    await places.getByRole('button', { name: 'Root', exact: true }).click()
    await expect(page.locator(CRUMB).last()).toHaveAttribute('title', '/')

    await page.keyboard.press('Escape')
    await expect(page.locator(DIALOG)).toBeHidden()
  })
})
