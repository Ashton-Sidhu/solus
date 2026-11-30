import type { SessionHistoryPage } from '@solus/contracts/session-history'

/** A session the warm can read: its id, and when it last changed. */
export interface WarmRecord {
  sessionId: string
  lastActivityAt: number
}

/** How one client reads and keeps the first pages of a host's sessions. */
export interface SessionHistoryWarmTarget<R extends WarmRecord> {
  /** Starts one warm of a host: the check that it may go on, or null when the host cannot warm now. */
  begin(serverId: string): (() => boolean) | null
  /** Waits before the first read, so the warm does not compete with the first paint. */
  waitUntilReady?(): Promise<void>
  /** Reads which pages the device keeps for the host, so that `savedAt` answers. */
  readKeys(serverId: string): Promise<void>
  /** When the device saved the record's page; undefined when it keeps none. */
  savedAt(serverId: string, record: R): number | undefined
  /** True for a row the warm never reads: it does not count against `maxSessions`. */
  skips?(serverId: string, record: R): boolean
  /** Reads and keeps the record's first page; null when the read did not start or is not kept. */
  read(serverId: string, record: R): Promise<SessionHistoryPage | null>
}

export interface SessionHistoryWarmerLimits {
  /** The top rows the warm considers. A row with a current saved page counts, and is not read. */
  maxSessions: number
  /** The reads of one batch. The next batch starts when every read of a batch has ended. */
  concurrency: number
  /** The warm stops when the pages it read reach this many characters. */
  maxCharacters: number
}

/**
 * Reads the first pages of a host's recent sessions before they open, on
 * desktop, web, and mobile, so that an open paints from the device and
 * confirms with a small answer. Rows go in the order given, top first. A later
 * warm of the same host, `cancel`, `stop`, or the target's own check stops the
 * batches that did not start.
 */
export class SessionHistoryWarmer<R extends WarmRecord> {
  private readonly runs = new Map<string, symbol>()

  constructor(
    private readonly target: SessionHistoryWarmTarget<R>,
    private readonly limits: SessionHistoryWarmerLimits,
  ) {}

  async warm(serverId: string, records: readonly R[]): Promise<void> {
    const canContinue = this.target.begin(serverId)
    if (!canContinue) return
    const run = Symbol('warm')
    this.runs.set(serverId, run)
    const isCurrent = () => this.runs.get(serverId) === run && canContinue()

    await this.target.waitUntilReady?.()
    if (!isCurrent()) return
    await this.target.readKeys(serverId)
    if (!isCurrent()) return

    const queue = records
      .filter((record) => !this.target.skips?.(serverId, record))
      .slice(0, this.limits.maxSessions)
      .filter((record) => {
        const savedAt = this.target.savedAt(serverId, record)
        return savedAt === undefined || savedAt < record.lastActivityAt
      })
    let savedCharacters = 0
    for (let start = 0; start < queue.length && isCurrent() && savedCharacters < this.limits.maxCharacters; start += this.limits.concurrency) {
      const pages = await Promise.all(queue.slice(start, start + this.limits.concurrency)
        .map((record) => this.target.read(serverId, record).catch(() => null)))
      for (const page of pages) if (page) savedCharacters += JSON.stringify(page).length
    }
    if (this.runs.get(serverId) === run) this.runs.delete(serverId)
  }

  /** Stops the reads of a host's warm that did not start. */
  cancel(serverId: string): void {
    this.runs.delete(serverId)
  }

  /** Stops every host's warm, e.g. when the account changes. */
  stop(): void {
    this.runs.clear()
  }
}
