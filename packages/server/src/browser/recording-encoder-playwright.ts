import { createRequire } from 'node:module'
import { createLogger } from '../logger'
import { chromiumExecutable } from './pinned-chromium'
import { openScriptEncoder, type EncoderPageValue } from './recording-encoder-script'
import { setBrowserRecordingEncoderHost, type BrowserRecordingEncoderHost } from './surface-driver'


const log = createLogger('browser', 'recording-encoder-playwright.ts')

interface EncoderPage {
  evaluate(expression: string): Promise<EncoderPageValue>
  close(): Promise<void>
}

interface EncoderBrowser {
  newPage(): Promise<EncoderPage>
  close(): Promise<void>
}

export interface EncoderChromium {
  launch(options: { executablePath?: string; headless: boolean; args: string[] }): Promise<EncoderBrowser>
}

export async function registerPlaywrightRecordingEncoderHost(
  chromium: EncoderChromium | null = null,
): Promise<(() => Promise<void>) | null> {
  if (!chromium && !hasPlaywrightCore()) return null
  let loading: Promise<EncoderChromium | null> | null = null
  const lazyChromium: EncoderChromium = chromium ?? {
    launch: async (options) => {
      loading ??= loadChromium()
      const loaded = await loading
      if (!loaded) throw new Error('playwright-core is not installed on this host.')
      return loaded.launch(options)
    },
  }
  const pool = playwrightEncoderPool(lazyChromium)
  setBrowserRecordingEncoderHost({ open: pool.open })
  return async () => {
    setBrowserRecordingEncoderHost(null)
    await pool.close()
  }
}

export interface PlaywrightEncoderPool extends BrowserRecordingEncoderHost {
  close(): Promise<void>
}

export function playwrightEncoderPool(
  chromium: EncoderChromium,
  executable: () => Promise<string | undefined> = chromiumExecutable,
): PlaywrightEncoderPool {
  let current: { browser: Promise<EncoderBrowser>; users: number } | null = null

  return {
    async open(size) {
      current ??= {
        browser: executable().then((executablePath) => chromium.launch({
          executablePath,
          headless: true,
          args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
        })),
        users: 0,
      }
      const pool = current
      pool.users += 1
      const release = async (): Promise<void> => {
        pool.users -= 1
        if (pool.users > 0 || current !== pool) return
        current = null
        await pool.browser.then((instance) => instance.close()).catch(() => {})
        log.info('browser_recording_encoder_closed', {})
      }
      let page: EncoderPage | null = null
      try {
        const opened = await (await pool.browser).newPage()
        page = opened
        return await openScriptEncoder(
          (expression) => opened.evaluate(expression),
          size,
          async () => {
            await opened.close().catch(() => {})
            await release()
          },
        )
      } catch (error) {
        await page?.close().catch(() => {})
        await release()
        throw error
      }
    },
    async close() {
      const closing = current
      current = null
      await closing?.browser.then((instance) => instance.close()).catch(() => {})
    },
  }
}

function hasPlaywrightCore(): boolean {
  const specifier = ['playwright', 'core'].join('-')
  try {
    createRequire(import.meta.url).resolve(`${specifier}/package.json`)
    return true
  } catch {
    return false
  }
}

async function loadChromium(): Promise<EncoderChromium | null> {
  const specifier = ['playwright', 'core'].join('-')
  try {
    const loaded: { chromium?: EncoderChromium } = await import(specifier)
    return loaded.chromium ?? null
  } catch {
    return null
  }
}
