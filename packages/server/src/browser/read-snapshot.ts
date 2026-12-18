import {
  BROWSER_RING_LIMIT,
  type BrowserElement,
  type BrowserPage,
  type BrowserSnapshot,
  type BrowserSnapshotOptions,
} from '@solus/contracts/browser-types'
import { cutText } from '@solus/contracts/text-cut'
import type { Page } from 'playwright-core'
import { z } from 'zod'
import { elementSnapshotExpression, SNAPSHOT_TEXT_LIMIT, snapshotChangesExpression } from './page-script'
import { captureTreeBytes, fitSnapshotTree, type SnapshotDestination } from './snapshot-budget'
import { snapshotElements } from './snapshot-elements'
import { captureMaskedTree, withoutDataPayload } from './snapshot-privacy'
import { beginSnapshot } from './snapshot-refs'
import type { BrowserSurfaceDriver } from './surface-driver'

const SNAPSHOT_TIMEOUT_MS = 10_000
let nextWatchId = 0

type Stage = (name: string, detail: string) => void

const structureSchema = z.object({
  title: z.string(),
  url: z.string(),
  loading: z.boolean(),
  visibleText: z.string(),
  textRange: z.object({ prefix: z.number(), start: z.number(), end: z.number() }).optional(),
  watching: z.boolean(),
  vitals: z.object({
    ttfbMs: z.number().nonnegative().optional(),
    fcpMs: z.number().nonnegative().optional(),
    lcpMs: z.number().nonnegative().optional(),
    cls: z.number().nonnegative().optional(),
    domContentLoadedMs: z.number().nonnegative().optional(),
    loadMs: z.number().nonnegative().optional(),
  }).optional().catch(undefined),
})

const changesSchema = z.object({ changes: z.number(), url: z.string() }).nullable()

async function readPresentation(
  driver: BrowserSurfaceDriver,
  options: BrowserSnapshotOptions,
  stage: Stage,
  signal: AbortSignal,
) {
  const watchId = ++nextWatchId
  const raw = await driver.evaluate(elementSnapshotExpression(options, watchId))
  let structure: z.output<typeof structureSchema>
  try {
    structure = structureSchema.parse(JSON.parse(raw))
  } catch {
    throw new PageChanged()
  }
  const result: Pick<BrowserSnapshot, 'screenshot' | 'changedDuringCapture'> = {}
  try {
    signal.throwIfAborted()
    if (options.screenshot !== false) {
      result.screenshot = await driver.captureScreenshot()
      stage('screenshot', `${Math.round(result.screenshot.length / 1024)}kb`)
    }
  } finally {
    if (structure.watching) {
      const changes = await driver.evaluate(snapshotChangesExpression(watchId))
        .then(changes => changesSchema.parse(JSON.parse(changes)))
        .catch(() => null)
      if (!changes) result.changedDuringCapture = 'navigation'
      else if (changes.changes > 0 || changes.url !== structure.url) result.changedDuringCapture = 'content'
      stage('changes', result.changedDuringCapture ?? 'none')
    }
  }
  return { structure, result }
}

function publishedElements(metadata: BrowserElement[], tree: string, mask: (text: string) => string): BrowserElement[] {
  const refs = new Map<string, string>()
  for (const [, ref, native] of tree.matchAll(/\[ref=([^\s\]]+-((?:f\d+)?e\d+))\]/g)) refs.set(native, ref)
  const elements: BrowserElement[] = []
  for (const element of metadata) {
    const ref = refs.get(element.ref)
    if (!ref) continue
    const entry = { ...element, ref, role: mask(element.role), label: mask(element.label) }
    if (element.value) entry.value = mask(element.value)
    if (element.identifier) entry.identifier = mask(element.identifier)
    if (element.coveredBy) entry.coveredBy = mask(element.coveredBy)
    if (element.source) entry.source = { ...element.source, file: mask(element.source.file) }
    elements.push(entry)
  }
  return elements
}

function diagnostics(driver: BrowserSurfaceDriver, mask: (text: string) => string) {
  const redact = (text: string) => mask(text.replace(/\bdata:[^,;]*[,;][\s\S]*/i, withoutDataPayload))
  const console = driver.consoleEntries().slice(-BROWSER_RING_LIMIT).map(entry => ({
    ...entry,
    text: redact(entry.text),
    source: entry.source && mask(withoutDataPayload(entry.source)),
  }))
  const network = driver.networkEntries().slice(-BROWSER_RING_LIMIT).map(entry => ({
    ...entry,
    url: mask(withoutDataPayload(entry.url)),
    method: mask(entry.method),
    failure: entry.failure && redact(entry.failure),
  }))
  return { console, network }
}

async function capturePage(
  page: Page,
  driver: BrowserSurfaceDriver,
  options: BrowserSnapshotOptions,
  stage: Stage,
  deadline: number,
  signal: AbortSignal,
  destination: SnapshotDestination,
) {
  let presentation: Awaited<ReturnType<typeof readPresentation>> | undefined
  const { tree: maskedTree, mask } = await captureMaskedTree(page, async () => {
    signal.throwIfAborted()
    const [aria, view] = await Promise.allSettled([
      page.ariaSnapshot({
        mode: 'ai', boxes: options.screenshot !== false, timeout: Math.max(1, deadline - Date.now()), signal,
      }),
      readPresentation(driver, options, stage, signal),
    ])
    signal.throwIfAborted()
    if (aria.status === 'rejected') throw aria.reason
    if (view.status === 'rejected') throw view.reason
    presentation = view.value
    if (presentation.result.changedDuringCapture === 'navigation') throw new PageChanged()
    return aria.value
  })
  signal.throwIfAborted()
  if (!presentation) throw new Error('The browser returned no page state.')
  const tree = fitSnapshotTree(maskedTree, captureTreeBytes[destination])
  const metadata = await snapshotElements(page, tree, options.maxElements)
  return { tree, mask, metadata, ...presentation }
}

class PageChanged extends Error {
  constructor() {
    super('The page changed during capture. Take another snapshot.')
  }
}

export async function readSnapshot(
  target: BrowserPage,
  driver: BrowserSurfaceDriver,
  options: BrowserSnapshotOptions,
  stage: Stage,
  destination: SnapshotDestination = 'rpc',
): Promise<BrowserSnapshot> {
  const deadline = Date.now() + SNAPSHOT_TIMEOUT_MS
  const timeout = new Error('Browser snapshot timed out. Try the snapshot again.')
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(timeout), SNAPSHOT_TIMEOUT_MS)
  })
  try {
    const page = await Promise.race([driver.automationPage(), expired])
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController()
      const { signal } = controller
      const changed = () => controller.abort(new PageChanged())
      page.on('frameattached', changed)
      page.on('framedetached', changed)
      page.on('framenavigated', changed)
      try {
        const refs = beginSnapshot(page)
        const { tree, mask, metadata, structure, result } = await Promise.race([
          capturePage(page, driver, options, stage, deadline, signal, destination),
          expired,
        ])
        signal.throwIfAborted()
        if (Date.now() >= deadline) throw timeout
        const accessibilityTree = refs.publish(tree)
        const elements = publishedElements(metadata, accessibilityTree, mask)
        stage('structure', `${elements.length} elements`)
        const snapshot: BrowserSnapshot = {
          browserPageId: target.browserPageId,
          url: mask(withoutDataPayload(structure.url || target.url)),
          title: mask(structure.title || target.title),
          viewport: target.viewport,
          appearance: target.appearance,
          accessibilityTree,
          elements,
          ...diagnostics(driver, mask),
          ...result,
          capturedAt: Date.now(),
        }
        if (structure.loading) snapshot.loading = true
        if (structure.visibleText) {
          // Mask whole values before cutting through a text node that spans the viewport.
          const text = mask(structure.visibleText)
          const range = text.length === structure.visibleText.length && structure.textRange
          const visible = range ? text.slice(0, range.prefix) + text.slice(range.start, range.end).trim() : text
          snapshot.visibleText = cutText(visible, SNAPSHOT_TEXT_LIMIT)
        }
        if (structure.vitals && Object.keys(structure.vitals).length > 0) snapshot.vitals = structure.vitals
        return snapshot
      } catch (error) {
        if (error === timeout || Date.now() >= deadline) throw timeout
        if (!signal.aborted && !(error instanceof PageChanged)) throw error
        if (attempt > 0) throw new PageChanged()
      } finally {
        page.off('frameattached', changed)
        page.off('framedetached', changed)
        page.off('framenavigated', changed)
        controller.abort()
      }
    }
  } finally {
    clearTimeout(timer)
  }
}
