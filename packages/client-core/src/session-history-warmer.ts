import type { SessionHistoryPage } from '@solus/contracts/session-history'
import { settleFor, type SessionState, type SessionView } from '@solus/contracts/session-state'

export interface WarmRecord {
  sessionId: string
  lastActivityAt: number
  state?: SessionState | null
  view?: SessionView | null
}

export function prioritizeWarmRecords<R extends WarmRecord>(
  records: readonly R[],
  openShare = 2,
  completedShare = 1,
): R[] {
  const sorted = [...records].sort((left, right) => right.lastActivityAt - left.lastActivityAt)
  const open: R[] = []
  const completed: R[] = []
  for (const record of sorted) {
    if (settleFor(record.state, record.view).settledAt != null) completed.push(record)
    else open.push(record)
  }
  const ordered: R[] = []
  let openIndex = 0
  let completedIndex = 0
  while (openIndex < open.length || completedIndex < completed.length) {
    for (let count = 0; count < openShare && openIndex < open.length; count++) ordered.push(open[openIndex++]!)
    for (let count = 0; count < completedShare && completedIndex < completed.length; count++) ordered.push(completed[completedIndex++]!)
  }
  return ordered
}

export interface SessionHistoryWarmTarget<R extends WarmRecord> {
  begin(serverId: string): (() => boolean) | null
  waitUntilReady?(): Promise<void>
  readKeys(serverId: string): Promise<void>
  savedAt(serverId: string, record: R): number | undefined
  skips?(serverId: string, record: R): boolean
  read(serverId: string, record: R, isCurrent: () => boolean): Promise<SessionHistoryPage | null>
  characters?(page: SessionHistoryPage): number | undefined
}

export interface SessionHistoryWarmerLimits {
  maxSessions: number
  concurrency: number
  maxCharacters: number
}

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
        .map((record) => this.target.read(serverId, record, isCurrent).catch(() => null)))
      for (const page of pages) if (page) savedCharacters += this.target.characters?.(page) ?? JSON.stringify(page).length
    }
    if (this.runs.get(serverId) === run) this.runs.delete(serverId)
  }

  cancel(serverId: string): void {
    this.runs.delete(serverId)
  }

  stop(): void {
    this.runs.clear()
  }
}
