import { formatParentPrompt, type OrchestrationItem } from '@solus/contracts/session-exchange'
import { type PromptDelivery } from '@solus/contracts/types'
import { createLogger } from '../../logger'

const log = createLogger('orchestration', 'parent-delivery.ts')


export const DELIVERY_RETRY_DELAYS_MS = [1_000, 5_000, 30_000, 120_000] as const

export type RetrySchedule = (delayMs: number, retry: () => void) => void

const scheduleRetry: RetrySchedule = (delayMs, retry) => {
  setTimeout(retry, delayMs).unref()
}

const TRANSIENT_CODES = new Set(['SQLITE_BUSY', 'SQLITE_LOCKED', 'SQLITE_IOERR', 'EBUSY', 'EAGAIN', 'EMFILE', 'ENFILE', 'ENOSPC'])

export function isTransientDeliveryError(error: Error): boolean {
  if ('code' in error && TRANSIENT_CODES.has(String(error.code))) return true
  return /database (table )?is locked|disk I\/O error/i.test(error.message)
}

export interface ParentDeliveryRuntime {
  promptSession(
    sessionId: string,
    prompt: string,
    delivery: PromptDelivery,
    order: { via: 'session-report'; exchangeIds?: string[]; reportExchangeIds?: string[] },
  ): Promise<{ disposition: 'started' | 'steered' | 'queued'; queueId?: string }>
  replaceQueuedPrompt(sessionId: string, queueId: string, text: string, reportExchangeIds?: string[], exchangeIds?: string[]): boolean
  hasQueuedPrompt(sessionId: string, queueId: string): boolean
  cancelQueuedPrompt(sessionId: string, queueId: string): boolean
  trackWork<T>(work: Promise<T>): Promise<T>
}

export interface DeliveryEntry {
  item: OrchestrationItem
  exchangeId: string
  targetSessionId: string
  noticeKey?: string
  continuationExchangeIds?: string[]
}

interface Outbox {
  queueId: string
  entries: DeliveryEntry[]
}

export class ParentDelivery {
  private readonly outboxes = new Map<string, Outbox>()
  private readonly held = new Map<string, DeliveryEntry[]>()
  private readonly chains = new Map<string, Promise<void>>()

  constructor(
    private readonly runtime: ParentDeliveryRuntime,
    private readonly recordDelivery: (exchangeIds: string[], state: 'queued' | 'accepted' | 'disposed', queueId?: string) => void,
    private readonly openSessions: (parentSessionId: string) => number,
    private readonly schedule: RetrySchedule = scheduleRetry,
  ) {}

  restore(parentSessionId: string, queueId: string, entries: DeliveryEntry[]): void {
    this.outboxes.set(parentSessionId, { queueId, entries })
  }

  deliver(parentSessionId: string, entry: DeliveryEntry | Promise<DeliveryEntry>, withHeld = false): void {
    this.serialize(parentSessionId, async () => {
      const item = await entry
      const waiting = withHeld ? this.held.get(parentSessionId) ?? [] : []
      if (withHeld) this.held.delete(parentSessionId)
      await this.putOrRetry(parentSessionId, [...waiting, item], 0)
    })
  }

  hold(parentSessionId: string, entry: DeliveryEntry): void {
    this.serialize(parentSessionId, async () => {
      const waiting = this.held.get(parentSessionId)
      if (waiting) waiting.push(entry)
      else this.held.set(parentSessionId, [entry])
      log.info('session_report_held', { parentSessionId, exchangeId: entry.exchangeId })
    })
  }

  release(parentSessionId: string): void {
    this.serialize(parentSessionId, async () => {
      const waiting = this.held.get(parentSessionId)
      if (!waiting) return
      this.held.delete(parentSessionId)
      await this.putOrRetry(parentSessionId, waiting, 0)
    })
  }

  discardHeld(parentSessionId: string): void {
    this.serialize(parentSessionId, async () => {
      const waiting = this.held.get(parentSessionId)
      if (!waiting) return
      this.held.delete(parentSessionId)
      this.recordDelivery(reportIds(waiting), 'disposed')
    })
  }

  afterDelivered(parentSessionId: string, then: () => void): void {
    this.serialize(parentSessionId, async () => then())
  }

  withdraw(parentSessionId: string, noticeKey: string): void {
    this.serialize(parentSessionId, async () => {
      const outbox = this.waitingOutbox(parentSessionId)
      if (!outbox || !outbox.entries.some((entry) => entry.noticeKey === noticeKey)) return
      const entries = outbox.entries.filter((entry) => entry.noticeKey !== noticeKey)
      if (entries.length === 0) {
        if (this.runtime.cancelQueuedPrompt(parentSessionId, outbox.queueId)) this.outboxes.delete(parentSessionId)
      } else if (this.runtime.replaceQueuedPrompt(parentSessionId, outbox.queueId, this.promptFor(parentSessionId, entries), reportIds(entries), continuationIds(entries))) {
        outbox.entries = entries
      }
      log.info('session_notice_withdrawn', { parentSessionId, noticeKey, remaining: entries.length })
    })
  }

  waitingReports(parentSessionId: string): Array<{ exchangeId: string; targetSessionId: string }> {
    const entries = this.waitingOutbox(parentSessionId)?.entries ?? []
    return entries.filter((entry) => entry.item.type === 'report').map(({ exchangeId, targetSessionId }) => ({ exchangeId, targetSessionId }))
  }

  private async putOrRetry(parentSessionId: string, entries: DeliveryEntry[], attempt: number): Promise<void> {
    try {
      await this.put(parentSessionId, entries)
    } catch (error) {
      const delayMs = DELIVERY_RETRY_DELAYS_MS[attempt]
      if (delayMs === undefined || !(error instanceof Error) || !isTransientDeliveryError(error)) throw error
      log.warn('session_report_retry_scheduled', { parentSessionId, attempt: attempt + 1, delayMs, error: String(error) })
      this.schedule(delayMs, () => this.serialize(parentSessionId, () => this.putOrRetry(parentSessionId, entries, attempt + 1)))
    }
  }

  private async put(parentSessionId: string, entries: DeliveryEntry[]): Promise<void> {
    const last = entries.at(-1)!
    const outbox = this.waitingOutbox(parentSessionId)
    if (outbox) {
      const merged = [...outbox.entries, ...entries]
      if (this.runtime.replaceQueuedPrompt(parentSessionId, outbox.queueId, this.promptFor(parentSessionId, merged), reportIds(merged), continuationIds(merged))) {
        outbox.entries = merged
        this.recordDelivery(reportIds(entries), 'queued', outbox.queueId)
        log.info('session_report_merged', { parentSessionId, exchangeId: last.exchangeId, items: merged.length })
        return
      }
    }
    const result = await this.runtime.promptSession(parentSessionId, this.promptFor(parentSessionId, entries), 'queue', {
      via: 'session-report',
      reportExchangeIds: reportIds(entries),
      exchangeIds: continuationIds(entries),
    })
    log.info('session_report_dispatched', { parentSessionId, exchangeId: last.exchangeId, kind: last.item.type, items: entries.length, disposition: result.disposition })
    this.recordDelivery(reportIds(entries), result.disposition === 'queued' ? 'queued' : 'accepted', result.queueId)
    if (result.disposition === 'queued' && result.queueId) {
      this.outboxes.set(parentSessionId, { queueId: result.queueId, entries })
    } else {
      this.outboxes.delete(parentSessionId)
    }
  }

  private waitingOutbox(parentSessionId: string): Outbox | undefined {
    const outbox = this.outboxes.get(parentSessionId)
    if (!outbox || !this.runtime.hasQueuedPrompt(parentSessionId, outbox.queueId)) return undefined
    return outbox
  }

  private promptFor(parentSessionId: string, entries: readonly DeliveryEntry[]): string {
    return formatParentPrompt(entries.map((entry) => entry.item), this.openSessions(parentSessionId))
  }

  private serialize(parentSessionId: string, work: () => Promise<void>): void {
    const previous = this.chains.get(parentSessionId) ?? Promise.resolve()
    const next = previous.then(work).catch((error) => {
      log.warn('session_report_failed', { parentSessionId, error: String(error) })
    })
    this.chains.set(parentSessionId, next)
    void this.runtime.trackWork(next).finally(() => {
      if (this.chains.get(parentSessionId) === next) this.chains.delete(parentSessionId)
    })
  }
}

function reportIds(entries: readonly DeliveryEntry[]): string[] {
  return entries.filter((entry) => entry.item.type === 'report').map((entry) => entry.exchangeId)
}

function continuationIds(entries: readonly DeliveryEntry[]): string[] {
  return [...new Set(entries.flatMap((entry) => entry.continuationExchangeIds ?? []))]
}
