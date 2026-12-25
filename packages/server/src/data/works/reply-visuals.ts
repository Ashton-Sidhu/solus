import type { ReplyHtmlLayout } from '@solus/contracts/session-history'
import { replyHtmlLayout } from '@solus/document-model/reply-html-layout'
import { browserHeadlessHost } from '../../browser/surface-driver'
import { artifactLayoutId, artifactLayoutStore } from './artifact-layout'
import { SAVE_CHECK_TIMEOUT_MS, saveCheckPreview } from './artifact-preview'

const MEASURE_WAIT_MS = SAVE_CHECK_TIMEOUT_MS + 2_000

const measuring = new Map<string, Promise<void>>()
let queue: Promise<void> = Promise.resolve()

export function measureReplyVisuals(reply: string): void {
  if (!browserHeadlessHost()) return
  for (const frame of replyHtmlLayout(reply, artifactLayoutId) ?? []) {
    const id = frame.attachmentId
    if (measuring.has(id)) continue
    const html = reply.slice(frame.bodyStart, frame.bodyEnd)
    const run = queue
      .then(async () => {
        if (!await artifactLayoutStore.hasSavedText(id)) await saveCheckPreview(html, async () => null)
      })
      .catch(() => {})
      .finally(() => measuring.delete(id))
    measuring.set(id, run)
    queue = run
  }
}

export async function replyVisualLayout(reply: string): Promise<ReplyHtmlLayout[] | undefined> {
  const pending = (replyHtmlLayout(reply, artifactLayoutId) ?? []).flatMap((frame) => measuring.get(frame.attachmentId) ?? [])
  if (pending.length) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.all(pending), new Promise((resolve) => { timer = setTimeout(resolve, MEASURE_WAIT_MS) })])
    clearTimeout(timer)
  }
  return artifactLayoutStore.replyLayoutOf(reply)
}
