import { z } from 'zod'
import { SOLUS_THEME_SNAPSHOT, sandboxThemeCss, wrapSandboxDocument } from '@solus/contracts/artifact-sandbox'
import { BROWSER_PARTITION_PREFIX, type BrowserConsoleEntry } from '@solus/contracts/browser-types'
import { inlineLocalImages } from '@solus/contracts/html-local-images'
import { MAX_REPLY_VISUAL_TEXT } from '@solus/contracts/session-history'
import { browserHeadlessHost, type BrowserSurfaceDriver } from '../../browser/surface-driver'
import { type ArtifactMeasurements, artifactLayoutStore } from './artifact-layout'
import { createLogger } from '../../logger'

const log = createLogger('folio', 'artifact-preview.ts')


export const ARTIFACT_PREVIEW_VIEWPORT = {
  width: 960,
  height: 720,
  deviceScaleFactor: 2,
} as const

const SETTLE_TIMEOUT_MS = 4_000

export type ArtifactPreviewAppearance = 'light' | 'dark'

export async function renderArtifactPreview(
  html: string,
  appearance: ArtifactPreviewAppearance = 'light',
): Promise<string> {
  const driver = await openPreviewPage(html, appearance, ARTIFACT_PREVIEW_VIEWPORT)
  try {
    await driver.evaluate(settleScript(SETTLE_TIMEOUT_MS))
    return await driver.captureScreenshot()
  } catch (error) {
    log.warn('artifact_preview_failed', { error: error instanceof Error ? error.message : String(error) })
    throw error
  } finally {
    await driver.dispose().catch(() => {})
  }
}

const ARTIFACT_STILL_HEIGHT = 450

export async function renderArtifactStill(html: string, appearance: ArtifactPreviewAppearance): Promise<string> {
  const themeCss = sandboxThemeCss(appearance === 'dark', (variable) => SOLUS_THEME_SNAPSHOT[appearance][variable])
  const driver = await openPreviewPage(wrapSandboxDocument(html, themeCss), appearance, {
    width: HTML_PREVIEW_DEFAULT_WIDTH,
    height: ARTIFACT_STILL_HEIGHT,
    deviceScaleFactor: 1,
  })
  try {
    await driver.evaluate(settleScript(SETTLE_TIMEOUT_MS))
    return await driver.captureScreenshot()
  } finally {
    await driver.dispose().catch(() => {})
  }
}

function headlessHost() {
  const host = browserHeadlessHost()
  if (!host) {
    throw new Error(
      'This host cannot render an artifact preview: it has no headless browser. Install playwright-core on the Solus server.',
    )
  }
  return host
}

function openPreviewPage(
  html: string,
  appearance: ArtifactPreviewAppearance,
  viewport: { width: number; height: number; deviceScaleFactor: number },
  fragment = '',
): Promise<BrowserSurfaceDriver> {
  return headlessHost().open({
    url: `data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}${fragment ? `#${encodeURI(fragment)}` : ''}`,
    partition: `${BROWSER_PARTITION_PREFIX}-artifact-preview`,
    emulation: {
      viewport: { mode: 'custom', orientation: 'landscape', ...viewport, hasTouch: false },
      appearance,
    },
    report: () => {},
  })
}

export const HTML_PREVIEW_DEFAULT_WIDTH = 736
export const HTML_PREVIEW_MIN_WIDTH = 320
export const HTML_PREVIEW_MAX_WIDTH = 1440
const HTML_PREVIEW_MEASURE_HEIGHT = 80
const HTML_PREVIEW_MAX_CAPTURE_HEIGHT = 4_000

export interface HtmlPreview {
  screenshot: string
  width: number
  appearance: ArtifactPreviewAppearance
  contentHeight: number
  console: BrowserConsoleEntry[]
  missingImages: string[]
  sizes?: ArtifactMeasurements
}

const ERROR_REPORTER = `<script>(function(){
  addEventListener("error", function(e){
    var t = e.target;
    if (t && t !== window && (t.src || t.href)) console.error("Failed to load " + (t.src || t.href));
    else {
      var message = e.message || "error";
      console.error((/^Uncaught/.test(message) ? "" : "Uncaught ") + message + (e.lineno ? " (line " + e.lineno + ")" : ""));
    }
  }, true);
  addEventListener("unhandledrejection", function(e){
    console.error("Unhandled rejection: " + (e.reason && e.reason.message || e.reason));
  });
})();</script>`


export const SAVE_CHECK_TIMEOUT_MS = 8_000

export async function saveCheckPreview(html: string, loadImage: ImageLoader, preview: typeof previewArtifactHtml = previewArtifactHtml): Promise<HtmlPreview | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), SAVE_CHECK_TIMEOUT_MS) })
  const checked = await Promise.race([preview({ html, loadImage }).catch(() => null), timeout])
  clearTimeout(timer)
  return checked
}

export interface AppPreviewHost {
  network: readonly string[]
  call(name: string, args: AppPreviewArguments): Promise<AppPreviewValue>
  route?: string
}

export const APP_PREVIEW_DEFAULT_WIDTH = 1100
export const APP_PREVIEW_HEIGHT = 800

const appPreviewValueSchema = z.json()
export type AppPreviewValue = z.infer<typeof appPreviewValueSchema>
const appPreviewArgumentsSchema = z.record(z.string(), appPreviewValueSchema)
export type AppPreviewArguments = z.infer<typeof appPreviewArgumentsSchema>
const appPreviewCallsSchema = z.array(z.object({ id: z.number(), name: z.string(), args: appPreviewArgumentsSchema.catch({}) }))

const APP_PREVIEW_CALLS_MS = 12_000
const APP_PREVIEW_POLL_MS = 120
const APP_PREVIEW_IDLE_POLLS = 3


const APP_PREVIEW_BRIDGE = `<script>(function(){
  var queue = [], pending = {}, next = 1;
  window.__solusAppPreview = {
    take: function(){ var out = queue; queue = []; return JSON.stringify(out); },
    settle: function(id, ok, value){
      var call = pending[id];
      if (!call) return;
      delete pending[id];
      if (ok) call.resolve(value); else call.reject(new Error(String(value)));
    },
    waiting: function(){ return Object.keys(pending).length; }
  };
  window.solusApp = { call: function(name, args){
    return new Promise(function(resolve, reject){
      var id = next++;
      pending[id] = { resolve: resolve, reject: reject };
      queue.push({ id: id, name: String(name), args: args || {} });
    });
  }, on: function(){ return function(){}; } };
})();</script>`

function evaluated(text: string): AppPreviewValue {
  const value = appPreviewValueSchema.parse(JSON.parse(text))
  const nested = z.string().safeParse(value)
  return nested.success ? appPreviewValueSchema.parse(JSON.parse(nested.data)) : value
}

async function answerAppCalls(driver: BrowserSurfaceDriver, app: AppPreviewHost): Promise<void> {
  const deadline = Date.now() + APP_PREVIEW_CALLS_MS
  let idlePolls = 0
  while (Date.now() < deadline && idlePolls < APP_PREVIEW_IDLE_POLLS) {
    const calls = appPreviewCallsSchema.parse(evaluated(await driver.evaluate('window.__solusAppPreview.take()')))
    if (calls.length === 0) {
      idlePolls++
      await driver.evaluate(`new Promise((resolve) => setTimeout(() => resolve('ok'), ${APP_PREVIEW_POLL_MS}))`)
      continue
    }
    idlePolls = 0
    await Promise.all(calls.map(async (call) => {
      const answer = await app.call(call.name, call.args).then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, value: error instanceof Error ? error.message : String(error) }),
      )
      await driver.evaluate(`window.__solusAppPreview.settle(${call.id}, ${answer.ok}, ${JSON.stringify(answer.value ?? null)}), 'ok'`)
    }))
  }
}

const MEASURE_SCRIPT = `(() => {
  const b = document.body, root = document.documentElement
  if (!b) return JSON.stringify(root ? root.scrollHeight : 0)
  const top = b.getBoundingClientRect().top + (window.scrollY || 0)
  return JSON.stringify(Math.ceil(Math.max(root.getBoundingClientRect().height, top + Math.max(b.scrollHeight, b.offsetHeight))))
})()`

export type ImageLoader = (path: string) => Promise<Blob | null>

const VISIBLE_TEXT_SCRIPT = `(() => {
  const root = document.documentElement, body = document.body
  if (!body || getComputedStyle(root).display === 'none' || getComputedStyle(body).display === 'none') return JSON.stringify('')
  return JSON.stringify(body.innerText.replace(/\\s+/g, ' ').trim().slice(0, ${MAX_REPLY_VISUAL_TEXT}))
})()`

async function readVisibleText(driver: BrowserSurfaceDriver): Promise<string | undefined> {
  try {
    const text = z.string().parse(JSON.parse(await driver.evaluate(VISIBLE_TEXT_SCRIPT)))
    return text || undefined
  } catch (error) {
    log.debug('artifact_visible_text_unavailable', { error: String(error) })
    return undefined
  }
}


export async function previewArtifactHtml(input: {
  html: string
  loadImage: ImageLoader
  width?: number
  appearance?: ArtifactPreviewAppearance
  app?: AppPreviewHost
}): Promise<HtmlPreview> {
  const appearance = input.appearance ?? 'light'
  const width = Math.round(Math.min(HTML_PREVIEW_MAX_WIDTH, Math.max(HTML_PREVIEW_MIN_WIDTH, input.width ?? (input.app ? APP_PREVIEW_DEFAULT_WIDTH : HTML_PREVIEW_DEFAULT_WIDTH))))
  const inlined = await inlineLocalImages(input.html, input.loadImage)
  const themeCss = sandboxThemeCss(appearance === 'dark', (variable) => SOLUS_THEME_SNAPSHOT[appearance][variable])
  const page = input.app
    ? wrapSandboxDocument(ERROR_REPORTER + APP_PREVIEW_BRIDGE + inlined.html, themeCss, false, { network: input.app.network })
    : wrapSandboxDocument(ERROR_REPORTER + inlined.html, themeCss)
  if (input.app) return previewAppWindow(page, input.app, { width, appearance, missingImages: inlined.missing })
  const driver = await openPreviewPage(page, appearance, { width, height: HTML_PREVIEW_MEASURE_HEIGHT, deviceScaleFactor: 1 })
  try {
    await driver.evaluate(settleScript(SETTLE_TIMEOUT_MS))
    const contentHeight = Number(JSON.parse(await driver.evaluate(MEASURE_SCRIPT))) || 0
    const captureHeight = Math.min(HTML_PREVIEW_MAX_CAPTURE_HEIGHT, Math.max(1, contentHeight))
    await driver.applyEmulation({
      viewport: { mode: 'custom', orientation: 'landscape', width, height: captureHeight, deviceScaleFactor: 1, hasTouch: false },
      appearance,
    })
    await driver.evaluate(settleScript(SETTLE_TIMEOUT_MS))
    const screenshot = await driver.captureScreenshot()
    const consoleEntries = driver.consoleEntries()
    const visibleText = await readVisibleText(driver)
    const sizes: ArtifactMeasurements = [[width, Math.max(1, contentHeight)]]
    try {
      for (const frameWidth of [320, 375, 430, 728]) {
        if (frameWidth === width) continue
        await driver.applyEmulation({
          viewport: { mode: 'custom', orientation: 'landscape', width: frameWidth, height: HTML_PREVIEW_MEASURE_HEIGHT, deviceScaleFactor: 1, hasTouch: false },
          appearance,
        })
        const height = Number(JSON.parse(await driver.evaluate(MEASURE_SCRIPT)))
        if (Number.isFinite(height) && height > 0) sizes.push([frameWidth, height])
      }
      sizes.sort((a, b) => a[0] - b[0])
      await artifactLayoutStore.saveMeasurements(input.html, sizes, visibleText)
    } catch (error) {
      log.debug('artifact_layout_unavailable', { error: String(error) })
    }
    return {
      screenshot,
      width,
      appearance,
      contentHeight,
      console: consoleEntries,
      missingImages: inlined.missing,
      sizes,
    }
  } catch (error) {
    log.warn('html_preview_failed', { error: error instanceof Error ? error.message : String(error) })
    throw error
  } finally {
    await driver.dispose().catch(() => {})
  }
}

async function previewAppWindow(
  page: string,
  app: AppPreviewHost,
  shown: Pick<HtmlPreview, 'width' | 'appearance' | 'missingImages'>,
): Promise<HtmlPreview> {
  const driver = await openPreviewPage(page, shown.appearance, { width: shown.width, height: APP_PREVIEW_HEIGHT, deviceScaleFactor: 1 }, app.route)
  try {
    await driver.evaluate(settleScript(SETTLE_TIMEOUT_MS))
    await answerAppCalls(driver, app)
    await driver.evaluate(settleScript(SETTLE_TIMEOUT_MS))
    return { ...shown, screenshot: await driver.captureScreenshot(), contentHeight: APP_PREVIEW_HEIGHT, console: driver.consoleEntries() }
  } catch (error) {
    log.warn('html_preview_failed', { error: error instanceof Error ? error.message : String(error) })
    throw error
  } finally {
    await driver.dispose().catch(() => {})
  }
}

function settleScript(timeoutMs: number): string {
  return `new Promise((resolve) => {
    const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve('ok')))
    if (document.readyState === 'complete') done()
    else window.addEventListener('load', done, { once: true })
    setTimeout(() => resolve('timeout'), ${timeoutMs})
  })`
}
