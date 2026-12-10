import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'


const ASSISTANT_PROMPT = 'MOCKMARKDOWN'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`
const ASSISTANT_MSG = `${ACTIVE_TAB} [data-testid="assistant-message"]`
const MESSAGE_INPUT = `${ACTIVE_SHELL} [data-testid="message-input"]`


async function spyQuoteContext(electronApp: import('@playwright/test').ElectronApplication) {
  await electronApp.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { __quoteCalls: Array<string | null> }
    g.__quoteCalls = []
    ipcMain.on('solus:set-quote-context', (_e, tabId: string | null) => g.__quoteCalls.push(tabId))
  })
}

function lastQuoteCall(electronApp: import('@playwright/test').ElectronApplication) {
  return electronApp.evaluate(() => {
    const calls = (globalThis as unknown as { __quoteCalls: Array<string | null> }).__quoteCalls
    return calls && calls.length ? calls[calls.length - 1] : null
  })
}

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
  test('selection is marked quotable only inside the conversation view', { tag: '@ci' }, async ({ page, electronApp }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend(ASSISTANT_PROMPT)
    await conversation.waitForResponse()

    await spyQuoteContext(electronApp)

    await selectContents(page, ASSISTANT_MSG)
    await expect.poll(() => lastQuoteCall(electronApp)).toEqual(expect.any(String))

    const input = page.locator(MESSAGE_INPUT)
    await input.click()
    await input.pressSequentially('draft text')
    await selectContents(page, MESSAGE_INPUT)
    await expect.poll(() => lastQuoteCall(electronApp)).toBeNull()
  })

  test('picking "Quote in reply" inserts the snippet as a blockquote in the composer', async ({ page, electronApp }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend(ASSISTANT_PROMPT)
    await conversation.waitForResponse()

    const sourceTabId = await page
      .locator(`${ACTIVE_TAB} .conversation-selectable`)
      .getAttribute('data-conversation-tab-id')
    expect(sourceTabId).toBeTruthy()
    await electronApp.evaluate(({ BrowserWindow }, tabId) => {
      BrowserWindow.getAllWindows()[0].webContents.send(
        'solus:quote-selection',
        'specific claim',
        tabId,
      )
    }, sourceTabId)

    const quote = page.locator(`${MESSAGE_INPUT} blockquote`)
    await expect(quote).toHaveText(/specific claim/, { timeout: 5_000 })

    await expect.poll(() =>
      page.evaluate((sel) => {
        const el = document.querySelector(sel)
        return !!el && (el === document.activeElement || el.contains(document.activeElement))
      }, MESSAGE_INPUT),
    ).toBe(true)

    await page.keyboard.type('my response')
    await expect(quote).toHaveText(/specific claim/)
    await expect(page.locator(`${MESSAGE_INPUT} blockquote >> text=my response`)).toHaveCount(0)
    await expect(page.locator(`${MESSAGE_INPUT} p`).last()).toHaveText('my response')
  })
})
