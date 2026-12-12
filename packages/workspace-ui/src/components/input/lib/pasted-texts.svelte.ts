import { SvelteMap } from 'svelte/reactivity'
import type { Attachment } from '@solus/contracts/types'
import { resolveHostMediaUrl, type HostMediaRequest } from '../../../lib/host-media-url.svelte'
import { summarizePastedText, type PastedTextSummary } from './pasted-text'

interface PastedText {
  text: string
  summary: PastedTextSummary
}

const MAX_REMEMBERED_TEXTS = 20

class PastedTexts {
  private readonly texts = new SvelteMap<string, PastedText>()

  remember(attachmentId: string, text: string): void {
    this.texts.delete(attachmentId)
    this.texts.set(attachmentId, { text, summary: summarizePastedText(text) })
    for (const oldest of this.texts.keys()) {
      if (this.texts.size <= MAX_REMEMBERED_TEXTS) break
      this.texts.delete(oldest)
    }
  }

  textFor(attachmentId: string): string | undefined {
    return this.texts.get(attachmentId)?.text
  }

  summaryFor(attachmentId: string): PastedTextSummary | undefined {
    return this.texts.get(attachmentId)?.summary
  }

  async load(attachment: Attachment, host: Pick<HostMediaRequest, 'serverId' | 'ctx'>): Promise<void> {
    if (this.texts.has(attachment.id)) return
    const url = await resolveHostMediaUrl({
      serverId: attachment.hostServerId ?? host.serverId,
      path: attachment.hostPath ?? attachment.path,
      ctx: host.ctx,
    })
    const response = await fetch(url)
    if (!response.ok) throw new Error(`The host answered ${response.status}.`)
    this.remember(attachment.id, await response.text())
  }
}

export const pastedTexts = new PastedTexts()
