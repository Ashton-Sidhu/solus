import type { UsageData } from '@solus/contracts/types'
import type { AgentRunRequest } from '../agent-runner'
import type { AcpConnection } from './acp-connection'
import { promptResultSchema, type AcpPromptUsage, type AcpStopReason } from './acp-protocol'
import type { z } from 'zod'

type JsonValue = z.core.util.JSONType

/** Adds one prompt's tokens to the turn's. Reasoning is part of the output. */
function addUsage(total: UsageData, usage: AcpPromptUsage): void {
  const add = (current: number | undefined, value: number | null | undefined) => value == null ? current : (current ?? 0) + value
  total.inputTokens = add(total.inputTokens, usage.inputTokens)
  total.outputTokens = add(total.outputTokens, usage.outputTokens)
  total.cacheReadTokens = add(total.cacheReadTokens, usage.cachedReadTokens)
  total.cacheCreationTokens = add(total.cacheCreationTokens, usage.cachedWriteTokens)
  total.reasoningTokens = add(total.reasoningTokens, usage.thoughtTokens == null ? null : Math.min(usage.thoughtTokens, usage.outputTokens))
}

/** The first ACP prompt of a turn and any steers that replace it. */
export class AcpPrompt {
  private latest: Promise<AcpStopReason> | null = null
  private settled = false
  readonly usage: UsageData = {}

  constructor(
    private readonly connection: AcpConnection,
    private readonly sessionId: string,
    private readonly signal: AbortSignal,
    private readonly isCurrent: () => boolean,
  ) {}

  get canSteer(): boolean {
    return !!this.latest && !this.settled && !this.signal.aborted
  }

  send(prompt: string, images: AgentRunRequest['imageAttachments']): void {
    const blocks: JsonValue[] = [{ type: 'text', text: prompt }]
    for (const image of images ?? []) {
      const match = /^data:([^;,]+);base64,(.*)$/s.exec(image.dataUrl)
      if (match) blocks.push({ type: 'image', mimeType: match[1]!, data: match[2]! })
    }
    const answer = this.connection.request('session/prompt', { sessionId: this.sessionId, prompt: blocks })
      .then((result) => {
        const parsed = promptResultSchema.parse(result)
        if (parsed.usage && this.isCurrent()) addUsage(this.usage, parsed.usage)
        return parsed.stopReason
      })
    // The most recent prompt alone controls when the turn can finish.
    void answer.catch(() => {})
    this.latest = answer
  }

  async follow(): Promise<AcpStopReason> {
    const cancel = () => this.connection.notify('session/cancel', { sessionId: this.sessionId })
    this.signal.addEventListener('abort', cancel, { once: true })
    try {
      let awaited = this.latest!
      while (true) {
        let stopReason: AcpStopReason | null = null
        try {
          stopReason = await awaited
        } catch (error) {
          if (awaited === this.latest) throw error
        }
        if (stopReason !== null && awaited === this.latest) {
          this.settled = true
          return stopReason
        }
        awaited = this.latest ?? awaited
      }
    } finally {
      this.signal.removeEventListener('abort', cancel)
    }
  }
}
