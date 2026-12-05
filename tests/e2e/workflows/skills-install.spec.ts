import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'



const ACTIVE_SHELL = '.workspace-shell'

async function openSkillsTab(app: AppPage) {
  await app.waitForWorkspace()
  await app.page.keyboard.press('ControlOrMeta+Comma')
  const skillsTab = app.page.locator(ACTIVE_SHELL).getByRole('tab', { name: 'Skills' })
  await skillsTab.waitFor({ state: 'visible', timeout: 5_000 })
  await skillsTab.click()
  await app.page.locator(ACTIVE_SHELL).getByRole('button', { name: 'Add skill' }).click()
}

test.describe('Skills install', () => {
  test('searches the registry, chooses a skill, and installs it across providers', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openSkillsTab(app)

    const shell = page.locator(ACTIVE_SHELL)
    const field = shell.getByTestId('skill-add-field')
    await expect(field).toBeVisible()
    await field.fill('react')

    const row = shell.getByTestId('skill-row')
    await expect(row).toHaveCount(1, { timeout: 5_000 })
    await expect(row).toContainText('mock-react-best-practices')

    await row.getByRole('checkbox', { name: 'Choose mock-react-best-practices' }).click()
    await shell.getByTestId('skill-add-install').click()
    await expect(shell.getByTestId('skill-install-row')).toHaveAttribute('data-state', 'done', { timeout: 5_000 })
    await expect(shell.getByText(/New sessions on .* can use them now/)).toBeVisible()
  })

  test('shows an empty state when the registry returns no matches', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openSkillsTab(app)

    const shell = page.locator(ACTIVE_SHELL)
    await shell.getByTestId('skill-add-field').fill('zzzznotarealskill')
    await expect(shell.getByText(/No skills on skills.sh match/)).toBeVisible({ timeout: 5_000 })
    await expect(shell.getByTestId('skill-row')).toHaveCount(0)
  })

  test('marks only the chosen skill installed when results share a name', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openSkillsTab(app)

    const shell = page.locator(ACTIVE_SHELL)
    const field = shell.getByTestId('skill-add-field')
    await field.fill('mock-testing')

    const rows = shell.getByTestId('skill-row')
    await expect(rows).toHaveCount(2, { timeout: 5_000 })
    await expect(rows.nth(0)).toContainText('mock-org/agent-skills')
    await expect(rows.nth(1)).toContainText('mock-org/other-skills')

    await rows.nth(0).getByRole('checkbox').click()
    await shell.getByTestId('skill-add-install').click()
    await expect(shell.getByTestId('skill-install-row')).toHaveCount(1)
    await expect(shell.getByTestId('skill-install-row')).toHaveAttribute('data-state', 'done', { timeout: 5_000 })

    await shell.getByRole('button', { name: 'Add more' }).click()
    await field.fill('mock-testing')
    await expect(rows).toHaveCount(2, { timeout: 5_000 })
    await expect(rows.nth(0).getByTestId('skill-present')).toBeVisible()
    await expect(rows.nth(1).getByRole('checkbox')).toBeVisible()
  })

  test('reads a private repository with a token given for this install only', async ({ page }) => {
    const app = new AppPage(page)
    await app.waitForAppReady()
    await openSkillsTab(app)

    const shell = page.locator(ACTIVE_SHELL)
    await shell.getByTestId('skill-add-field').fill('mock-org/private-skills')
    await expect(shell.getByRole('alert')).toContainText('cannot read mock-org/private-skills', { timeout: 5_000 })
    await shell.getByRole('button', { name: 'Add a token' }).click()
    await shell.getByLabel('GitHub token').fill(`github_pat_${'A'.repeat(40)}`)
    await shell.getByRole('button', { name: 'Retry' }).click()

    const rows = shell.getByTestId('skill-row')
    await expect(rows).toHaveCount(2, { timeout: 5_000 })
    await rows.nth(0).getByRole('checkbox').click()
    await shell.getByTestId('skill-add-install').click()
    await expect(shell.getByTestId('skill-install-row')).toHaveAttribute('data-state', 'done', { timeout: 5_000 })
    await expect(shell.getByText('Token not kept')).toBeVisible()
  })
})
