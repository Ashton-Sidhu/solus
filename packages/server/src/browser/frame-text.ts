import type { Frame, Page } from 'playwright-core'
import { waitConditionExpression } from './page-script'
import type { BrowserSurfaceDriver } from './surface-driver'

const MIN_SEARCH_MS = 100
const MAX_SEARCH_MS = 500

async function showsText(frame: Frame, main: Frame, expression: string): Promise<boolean> {
  if (!await frame.evaluate<boolean>(expression)) return false
  // innerText returns the text of a document even when its iframe is hidden.
  for (let current = frame; current !== main;) {
    const parent = current.parentFrame()
    if (!parent) return false
    const element = await current.frameElement()
    try {
      if (!await element.isVisible()) return false
    } finally {
      void element.dispose().catch(() => {})
    }
    current = parent
  }
  return !frame.isDetached()
}

async function searchFrames(page: Page, text: string): Promise<boolean> {
  const main = page.mainFrame()
  const expression = waitConditionExpression({ text })
  const searches = page.frames().filter(frame => frame !== main).map(async frame => {
    if (!await showsText(frame, main, expression)) throw new Error('No visible match.')
    return true
  })
  return Promise.any(searches)
}

/** The time limit keeps a frame that does not answer from delaying the next check of the page. */
export async function visibleFrameHasText(driver: BrowserSurfaceDriver, text: string, remainingMs: number): Promise<boolean> {
  const limitMs = Math.min(MAX_SEARCH_MS, Math.max(MIN_SEARCH_MS, remainingMs))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      driver.automationPage().then(page => searchFrames(page, text)).catch(() => false),
      new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), limitMs) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
