import { stripVTControlCharacters } from 'node:util'
import type { Locator } from 'playwright-core'
import type { BrowserInteractOp, BrowserInteractResult } from '@solus/contracts/browser-types'
import { selectValues, typeInto } from './browser-form-actions'
import { recordingGlideExpression } from './recording-overlay-script'
import { targetLocator } from './snapshot-refs'
import type { BrowserSurfaceDriver } from './surface-driver'

export type BrowserAction = (
  | Extract<BrowserInteractOp, { kind: 'click' | 'hover' | 'type' | 'select' | 'scroll' | 'drag' | 'press' }>
  | { kind: 'upload'; ref: string; paths: string[] }
) & { timeoutMs?: number }

const DEFAULT_ACTION_TIMEOUT_MS = 15_000

export async function runBrowserAction(
  driver: BrowserSurfaceDriver,
  op: BrowserAction,
  recording: boolean,
  signal: AbortSignal,
): Promise<BrowserInteractResult> {
  const deadline = Date.now() + (op.timeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS)
  const remaining = () => {
    signal.throwIfAborted()
    const timeout = deadline - Date.now()
    if (timeout <= 0) throw new DOMException('The browser action timed out.', 'TimeoutError')
    return timeout
  }
  let clickTarget: Locator | undefined
  try {
    const page = await driver.automationPage()
    if (op.kind === 'press') {
      signal.throwIfAborted()
      await page.keyboard.press(op.key)
      return { ok: true }
    }
    if (op.kind === 'scroll') {
      const options = { timeout: remaining(), signal }
      if (op.ref === undefined) {
        await page.locator(':root').evaluate((root, y) => root.ownerDocument.defaultView?.scrollBy(0, y), op.deltaY, options)
      } else {
        await targetLocator(page, op.ref).evaluate((element, y) => element.scrollBy(0, y), op.deltaY, options)
      }
      return { ok: true }
    }
    const target = targetLocator(page, op.ref)
    if (op.kind === 'upload') {
      await target.setInputFiles(op.paths, { timeout: remaining(), signal })
      return { ok: true }
    }
    if (op.kind === 'select') {
      const selected = await selectValues(target, op.values, remaining())
      return { ok: true, value: JSON.stringify(selected) }
    }
    const destination = op.kind === 'drag' ? targetLocator(page, op.toRef) : undefined
    if (destination) await destination.waitFor({ state: 'attached', timeout: remaining(), signal })
    if (recording) {
      await target.scrollIntoViewIfNeeded({ timeout: remaining(), signal })
      await glideTo(driver, target, remaining(), signal)
    }
    if (op.kind === 'click') {
      const timeout = remaining()
      clickTarget = target
      await target.click({ timeout, signal })
    } else if (op.kind === 'hover') {
      await target.hover({ timeout: remaining(), signal })
    } else if (op.kind === 'type') {
      await typeInto(page, target, op.text, op.clear === true, remaining())
    } else if (destination) {
      const timeout = remaining()
      await Promise.all([
        target.dragTo(destination, { timeout, steps: 5, signal }),
        recording && glideTo(driver, destination, timeout, signal).catch(() => {}),
      ])
    }
    return { ok: true }
  } catch (error) {
    return actionFailure(op, error instanceof Error ? error : new Error(String(error)), clickTarget)
  }
}

async function actionFailure(op: BrowserAction, error: Error, clickTarget?: Locator): Promise<BrowserInteractResult> {
  const message = stripVTControlCharacters(error.message)
  const firstLine = message.split('\n')[0]
  if (/strict mode violation/.test(firstLine)) {
    return { ok: false, message: 'Multiple elements match the target. Take a new browser_snapshot and use a unique ref.' }
  }
  if (error.name !== 'TimeoutError') return { ok: false, message: firstLine }
  const reason = message.split('\n').map(line => line.trim())
    .findLast(line => /^- element is (?:not |outside)|intercepts pointer events/.test(line))
  const reference = 'ref' in op && op.ref ? ` ${op.ref.slice(0, 200)}` : ''
  const warning = clickTarget ? 'The click may have happened. Check the page before retrying. ' : ''
  const status = clickTarget ? await clickTargetStatus(clickTarget) : ''
  const detail = reason?.includes('intercepts pointer events')
    ? ' Another element intercepts pointer events. Check for a dialog or overlay.'
    : reason ? ` The ${reason.slice(2, 300)}.` : ''
  return { ok: false, message: `${warning}Timed out waiting for ${op.kind}${reference}.${detail}${status} Take a new browser_snapshot.` }
}

async function glideTo(driver: BrowserSurfaceDriver, target: Locator, timeout: number, signal: AbortSignal): Promise<void> {
  const box = await target.boundingBox({ timeout, signal })
  if (!box) return
  await driver.evaluate(recordingGlideExpression({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))
}

async function clickTargetStatus(target: Locator): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const count = await Promise.race([
      target.count().catch(() => undefined),
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 250) }),
    ])
    if (count === undefined) return ''
    return count === 0 ? ' The target is gone.' : ' The target still exists.'
  } finally {
    clearTimeout(timer)
  }
}
