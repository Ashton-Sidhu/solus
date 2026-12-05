import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'


test.describe('Projects settings tab', () => {
  test('gear opens the Projects tab with project config shown', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()

    if (await page.locator('.workspace-layout .workspace-body.project-panel-collapsed').count()) {
      await page.keyboard.press('Alt+m')
    }
    const gear = page.locator('button[aria-label="Project settings"]:visible').first()
    await expect(gear).toBeVisible()

    await gear.click()

    const projectsTab = page.locator('[role="tablist"]:visible [role="tab"]', { hasText: 'Projects' })
    await expect(projectsTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator(':visible', { hasText: /^Run commands$/ }).first()).toBeVisible()
  })

  test('run commands editor supports multiple rows', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await app.waitForWorkspace()

    await page.keyboard.press('ControlOrMeta+Comma')
    await page.locator('[role="tablist"]:visible [role="tab"]', { hasText: 'Projects' }).click()

    const commandInputs = page.locator('input[aria-label="Run command"]:visible')
    await expect(commandInputs).toHaveCount(1)

    await page.locator('button:visible', { hasText: 'Add command' }).click()
    await expect(commandInputs).toHaveCount(2)
    await commandInputs.nth(0).fill('npm run dev')
    await commandInputs.nth(1).fill('npm run worker')
    await expect(page.locator('input[aria-label="Port override"]:visible')).toHaveCount(2)

    await page.locator('button[aria-label="Remove command"]:visible').nth(1).click()
    await expect(commandInputs).toHaveCount(1)
    await expect(commandInputs.first()).toHaveValue('npm run dev')
  })
})
