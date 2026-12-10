import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'

test.describe('Keybindings editor', () => {
  test('Settings search and shortcut search keep separate input values', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()

    await page.keyboard.press('ControlOrMeta+Comma')
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Keybindings', exact: true }).click()
    const settingsSearch = settings.getByRole('textbox', { name: 'Search', exact: true })
    const shortcutSearch = settings.getByRole('textbox', { name: 'Search shortcuts', exact: true })

    await shortcutSearch.pressSequentially('t')
    await expect(shortcutSearch).toHaveValue('t')
    await shortcutSearch.pressSequentially('oggle sidebar')
    await expect(shortcutSearch).toHaveValue('toggle sidebar')
    await expect(settingsSearch).toHaveValue('')
    await expect(settings.getByRole('button', { name: 'Rebind Toggle sidebar', exact: true })).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Rebind New session', exact: true })).toBeHidden()

    await shortcutSearch.press('Escape')
    await expect(shortcutSearch).toBeFocused()
    await expect(shortcutSearch).toHaveValue('')

    await settingsSearch.fill('toggle sidebar')
    await expect(shortcutSearch).toHaveValue('')
    await expect(settings.getByRole('button', { name: 'Rebind Toggle sidebar', exact: true })).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Rebind New session', exact: true })).toBeHidden()

    await shortcutSearch.fill('new session')
    await expect(settingsSearch).toHaveValue('toggle sidebar')
    await expect(settings.getByRole('button', { name: 'Rebind New session', exact: true })).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Rebind Toggle sidebar', exact: true })).toBeHidden()

    await shortcutSearch.press('Escape')
    await expect(shortcutSearch).toHaveValue('')
    await expect(settingsSearch).toHaveValue('toggle sidebar')
    await expect(settings.getByRole('button', { name: 'Rebind Toggle sidebar', exact: true })).toBeVisible()
  })

  test('rebinding and resetting the sidebar shortcut changes the live action and its labels', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()

    await page.keyboard.press('ControlOrMeta+Comma')
    await page.getByRole('tab', { name: 'Keybindings' }).click()

    const row = page.locator('.kb-row:visible', { hasText: 'Toggle sidebar' }).first()
    await expect(row).toBeVisible()
    const comboBtn = row.getByRole('button', { name: 'Rebind Toggle sidebar' })
    await expect(comboBtn).toContainText('B')

    await comboBtn.click()
    await expect(row.locator('.kb-record')).toBeVisible()
    await page.keyboard.press('Alt+y')

    await expect(comboBtn).toContainText('Y')

    await page.keyboard.press('Escape')
    const expandSidebar = page.getByRole('button', { name: 'Expand sidebar', exact: true })
    await expect(expandSidebar).not.toBeVisible()
    await page.keyboard.press('Alt+y')
    await expect(expandSidebar).toBeVisible()
    await page.keyboard.press('Alt+y')
    await expect(expandSidebar).not.toBeVisible()

    await page.keyboard.press('ControlOrMeta+Comma')
    await page.getByRole('tab', { name: 'Keybindings' }).click()
    await row.getByRole('button', { name: 'Reset Toggle sidebar to default' }).click()
    await expect(comboBtn).toContainText('B')
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+b')
    await expect(expandSidebar).toBeVisible()
    await page.keyboard.press('ControlOrMeta+b')
    await expect(expandSidebar).not.toBeVisible()
  })
})
