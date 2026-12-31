import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'


const ASSISTANT_PROMPT = 'MOCKMARKDOWN'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`
const ASSISTANT_MSG = `${ACTIVE_TAB} [data-testid="assistant-message"]`
const MESSAGE_INPUT = `${ACTIVE_SHELL} [data-testid="message-input"]`


async function selectContents(page: import('@playwright/test').Page, selector: string) {
  await page.evaluate((sel) => {
    const el = [...document.querySelectorAll(sel)].pop()
    if (!el) throw new Error(`no element for ${sel}`)
    const range = document.createRange()
    range.selectNodeContents(el)
    const s = window.getSelection()!
    s.removeAllRanges()
    s.addRange(range)
  }, selector)
}

test.describe('Quote in reply', () => {
  test('Cite in the selection menu inserts the snippet as a blockquote in the composer', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend(ASSISTANT_PROMPT)
    await conversation.waitForResponse()

    const paragraph = page.locator(`${ASSISTANT_MSG} p`).last()
    const snippet = (await paragraph.innerText()).trim()
    await selectContents(page, `${ASSISTANT_MSG} p`)
    await paragraph.click({ button: 'right' })

    const menu = page.getByRole('menu', { name: 'Selection actions' })
    await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Cite' }).click()

    const quote = page.locator(`${MESSAGE_INPUT} blockquote`)
    await expect(quote).toContainText(snippet, { timeout: 5_000 })

    await expect.poll(() =>
      page.evaluate((sel) => {
        const el = document.querySelector(sel)
        return !!el && (el === document.activeElement || el.contains(document.activeElement))
      }, MESSAGE_INPUT),
    ).toBe(true)

    await page.keyboard.type('my response')
    await expect(quote).toContainText(snippet)
    await expect(page.locator(`${MESSAGE_INPUT} blockquote >> text=my response`)).toHaveCount(0)
    await expect(page.locator(`${MESSAGE_INPUT} p`).last()).toHaveText('my response')
  })
})
