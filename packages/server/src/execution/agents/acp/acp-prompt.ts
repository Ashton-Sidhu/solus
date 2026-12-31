import type { UsageData } from '@solus/contracts/types'
import type { AgentRunRequest } from '../agent-runner'
import type { AcpConnection } from './acp-connection'
import { acpAttachmentBlocks, type AcpPromptFiles } from './acp-attachments'
import { STOP_REASONS, promptResultSchema, type AcpPromptUsage, type AcpSessionUpdate, type AcpStopReason } from './acp-protocol'
import { z } from 'zod'

type JsonValue = z.core.util.JSONType

export const ACP_CANCEL_RELEASE_MS = 15_000
const JOIN_RECEIPT_MS = 5_000
const SILENCE_SLICE_MS = 60_000
const HOST_SLEEP_TOLERANCE_MS = 10_000

function addUsage(total: UsageData, usage: AcpPromptUsage): void {
  const add = (current: number | undefined, value: number | null | undefined) => value == null ? current : (current ?? 0) + value
  total.inputTokens = add(total.inputTokens, usage.inputTokens)
  total.outputTokens = add(total.outputTokens, usage.outputTokens)
  total.cacheReadTokens = add(total.cacheReadTokens, usage.cachedReadTokens)
  total.cacheCreationTokens = add(total.cacheCreationTokens, usage.cachedWriteTokens)
  total.reasoningTokens = add(total.reasoningTokens, usage.thoughtTokens == null ? null : Math.min(usage.thoughtTokens, usage.outputTokens ?? usage.thoughtTokens))
}

export class AcpPromptSilentError extends Error {
  constructor(readonly silentMs: number) {
    super(`The agent sent nothing for ${Math.round(silentMs / 1000)} seconds.`)
    this.name = 'AcpPromptSilentError'
  }
}

export interface AcpPromptWatch {
  v2?: boolean
  inactivityMs?: number
  cancelReleaseMs?: number
  opensWithoutPrompt?: boolean
  isPaused(): boolean
}

type PromptAnswer = Promise<AcpStopReason | null>
type PromptResult = { stopReason: AcpStopReason } | { error: Error }

export class AcpPrompt {
  private usageOwed = 0
  private usageReports = 0
  private foreground = false
  private idle: PromptResult | null = null
  private latest: PromptAnswer | null = null
  private readonly unanswered = new Set<PromptAnswer>()
  private readonly joins = new Map<PromptAnswer, PromptAnswer>()
  private result: PromptResult | 'accepted' | null = null
  private settled = false
  private lastProgressAt = 0
  private poke: () => void = () => {}
  private dispatching: Promise<void> | null = null
  cancelIgnored = false
  readonly usage: UsageData = {}

  constructor(
    private readonly connection: AcpConnection,
    private readonly sessionId: string,
    private readonly signal: AbortSignal,
    private readonly isCurrent: () => boolean,
    private readonly watch: AcpPromptWatch = { isPaused: () => false },
  ) {}

  get canSteer(): boolean {
    return (!!this.latest || this.watch.opensWithoutPrompt === true) && !this.settled && !this.signal.aborted
  }

  get hasSent(): boolean {
    return this.latest !== null
  }

  get isWaiting(): boolean {
    return this.latest !== null && !this.settled
  }

  get usageCoverage() {
    return { reports: this.usageReports, owed: this.usageOwed }
  }

  recordForegroundUsage(usage: AcpPromptUsage | null): void {
    this.usageOwed++
    this.takeUsage(usage)
  }

  private takeUsage(usage: AcpPromptUsage | null | undefined): void {
    if (!this.isCurrent() || !usage || ![usage.inputTokens, usage.outputTokens, usage.thoughtTokens, usage.cachedReadTokens, usage.cachedWriteTokens].some(value => value != null)) return
    this.usageReports++
    addUsage(this.usage, usage)
  }

  progress(): void {
    this.lastProgressAt = Date.now()
  }

  state(state: string, reason?: string | null): void {
    if (!this.latest || this.settled) return
    this.progress()
    if (state === 'running' || state === 'requires_action') this.foreground = true
    if (state !== 'idle' || !this.foreground) return
    this.foreground = false
    this.idle = reason === 'error'
      ? { error: new Error('The ACP agent reported a foreground error.') }
      : { stopReason: z.enum(STOP_REASONS).catch('end_turn').parse(reason) }
    this.poke()
  }

  disconnected(error: Error): void {
    this.latest = null
    this.result = { error }
    this.poke()
  }

  send(prompt: string, images: AgentRunRequest['imageAttachments'], files?: AcpPromptFiles): void {
    const blocks: JsonValue[] = [{ type: 'text', text: prompt }]
    for (const image of images ?? []) {
      const match = /^data:([^;,]+);base64,(.*)$/s.exec(image.dataUrl)
      if (match) blocks.push({ type: 'image', mimeType: match[1]!, data: match[2]! })
    }
    this.idle = null
    this.settled = false
    if (!this.watch.v2) this.usageOwed++
    const answer = this.dispatch(blocks, files)
    if (!this.latest) this.progress()
    this.latest = answer
    this.unanswered.add(answer)
    this.result = null
    answer.then(
      (stopReason) => this.settle(answer, stopReason === null ? 'accepted' : { stopReason }),
      (error: Error) => this.settle(answer, { error }),
    )
    this.poke()
  }

  /**
   * Adds a message to the prompt that the agent still works on, and tells if the agent received it.
   * agy answers the earlier prompt as soon as it has saved the new one. It refuses the new one while a
   * permission or question waits, and the earlier prompt then goes on.
   */
  async join(prompt: string): Promise<boolean> {
    const earlier = this.latest
    if (!earlier || !this.canSteer || !this.unanswered.has(earlier)) return false
    this.send(prompt, undefined)
    const joined = this.latest!
    this.joins.set(joined, earlier)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<boolean>((resolve) => {
        earlier.then(() => resolve(true), () => {})
        joined.then(() => resolve(true), () => resolve(false))
        // A write to the pipe is not a receipt. Keep an unconfirmed report eligible for queued delivery.
        timer = setTimeout(() => resolve(false), JOIN_RECEIPT_MS)
      })
    } finally {
      clearTimeout(timer)
    }
  }

  private dispatch(blocks: JsonValue[], files: AcpPromptFiles | undefined): PromptAnswer {
    const request = (prompt: JsonValue[]) => this.connection.request('session/prompt', { sessionId: this.sessionId, prompt })
      .then((result) => {
        if (this.watch.v2) {
          z.object({ messageId: z.string() }).parse(result)
          return null
        }
        const parsed = promptResultSchema.parse(result)
        this.takeUsage(parsed.usage)
        return parsed.stopReason
      })
    const before = this.dispatching
    if (!files?.attachments?.length && !before) return request(blocks)
    const ready = Promise.all([before, files?.attachments?.length ? acpAttachmentBlocks(files).catch(() => []) : []])
      .then(([, attached]) => [...blocks, ...attached])
    const sent = ready.then(request)
    const dispatched = ready.then(() => {
      if (this.dispatching === dispatched) this.dispatching = null
    })
    this.dispatching = dispatched
    return sent
  }

  private settle(answer: PromptAnswer, result: PromptResult | 'accepted'): void {
    this.unanswered.delete(answer)
    const earlier = this.joins.get(answer)
    this.joins.delete(answer)
    if (answer !== this.latest) return
    if (earlier && result !== 'accepted' && 'error' in result && this.unanswered.has(earlier)) {
      this.latest = earlier
      this.usageOwed--
      return
    }
    this.result = result
    this.poke()
  }

  async follow(): Promise<AcpStopReason> {
    let cancelExpired = false
    let cancelTimer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => {
      this.connection.notify('session/cancel', { sessionId: this.sessionId })
      cancelTimer = setTimeout(() => {
        cancelExpired = true
        this.poke()
      }, this.watch.cancelReleaseMs ?? ACP_CANCEL_RELEASE_MS)
      cancelTimer.unref?.()
      this.poke()
    }
    if (this.signal.aborted) onAbort()
    else this.signal.addEventListener('abort', onAbort, { once: true })
    try {
      while (true) {
        const result = this.result === 'accepted' ? this.idle : this.result
        if (result) {
          this.settled = true
          if ('error' in result) throw result.error
          return result.stopReason
        }
        if (cancelExpired) {
          this.settled = true
          this.cancelIgnored = true
          return 'cancelled'
        }
        const silentMs = this.signal.aborted ? null : this.silentFor()
        if (silentMs !== null) {
          this.settled = true
          throw new AcpPromptSilentError(silentMs)
        }
        await this.nextChange()
      }
    } finally {
      clearTimeout(cancelTimer)
      this.signal.removeEventListener('abort', onAbort)
      this.poke = () => {}
    }
  }

  private silentFor(): number | null {
    const limit = this.watch.inactivityMs
    if (!limit) return null
    if (this.watch.isPaused()) {
      this.progress()
      return null
    }
    return Date.now() - this.lastProgressAt >= limit ? limit : null
  }

  private async nextChange(): Promise<void> {
    const limit = this.watch.inactivityMs
    const startedAt = Date.now()
    const slice = limit ? Math.max(1, Math.min(SILENCE_SLICE_MS, this.lastProgressAt + limit - startedAt)) : null
    let timer: ReturnType<typeof setTimeout> | undefined
    await new Promise<void>((resolve) => {
      this.poke = resolve
      if (slice !== null) timer = setTimeout(resolve, slice)
    })
    clearTimeout(timer)
    if (slice !== null && Date.now() - startedAt > slice + HOST_SLEEP_TOLERANCE_MS) this.progress()
  }
}

const NEW_OUTPUT = new Set<AcpSessionUpdate['sessionUpdate']>(['agent_message_chunk', 'agent_thought_chunk', 'tool_call'])

export class AcpSteerOrder {
  private replyOpen = false
  private boundaryPassed = false
  private held: string[] = []

  constructor(private readonly afterReply: boolean) {}

  hold(text: string): boolean {
    if (!this.afterReply || (!this.replyOpen && this.held.length === 0)) return false
    this.held.push(text)
    return true
  }

  observe(update: AcpSessionUpdate): string[] {
    if (update.sessionUpdate === 'usage_update') {
      this.replyOpen = false
      if (this.held.length > 0) this.boundaryPassed = true
      return []
    }
    if (!NEW_OUTPUT.has(update.sessionUpdate)) return []
    this.replyOpen = true
    return this.boundaryPassed ? this.drain() : []
  }

  requested(): string[] {
    return this.boundaryPassed ? this.drain() : []
  }

  drain(): string[] {
    const held = this.held
    this.held = []
    this.boundaryPassed = false
    return held
  }
}
