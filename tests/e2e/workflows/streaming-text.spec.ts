import { test, expect } from '../fixtures/electron-app'
import { AppPage } from '../helpers/app.page'
import { ConversationPage } from '../helpers/conversation.page'


const MARKDOWN_PROMPT = 'MOCKMARKDOWN'

const ACTIVE_SHELL = '.workspace-shell'
const ACTIVE_TAB = `${ACTIVE_SHELL} .tab-slot:not(.tab-hidden)`

test.describe('Streaming text rendering', () => {
  test('streamed text renders as markdown (not raw syntax) after commit', { tag: '@ci' }, async ({ page }) => {
    const app = new AppPage(page)
    const conversation = new ConversationPage(page)
    await app.waitForAppReady()

    await conversation.typeAndSend(MARKDOWN_PROMPT)
    await conversation.waitForResponse()

    const messages = page.locator(`${ACTIVE_TAB} [data-testid="assistant-message"]`)

    await expect(messages.last().locator('strong').first()).toBeVisible()
    await expect(messages).toHaveCount(1)

    const rawText = await messages.first().textContent() ?? ''
    expect(rawText).not.toContain('**')
    expect(rawText).not.toContain('##')
  })
})
