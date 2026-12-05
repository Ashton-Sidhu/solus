import { z } from 'zod'
import { forwardCompatibleArray } from './forward-compat'
import { classifySendFailure, type OutboxStorage } from './send-outbox'


export interface SessionListChange {
  settled?: boolean
  archived?: boolean
}

export interface QueuedSessionListChange extends SessionListChange {
  sessionId: string
  queuedAt: number
}

const KEY_PREFIX = 'solus.sessionListOutbox.v1.'

const queuedChangeSchema = z.looseObject({
  sessionId: z.string().min(1),
  settled: z.boolean().optional().catch(undefined),
  archived: z.boolean().optional().catch(undefined),
  queuedAt: z.number().catch(0),
})
const queueSchema = forwardCompatibleArray(queuedChangeSchema)


// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function waitsForHost(error: unknown): boolean {
  return classifySendFailure(error) === 'transient'
}

function browserStorage(): OutboxStorage {
  return globalThis.localStorage
}

export class SessionListOutbox {
  constructor(private readonly storage: () => OutboxStorage = browserStorage) {}

  queue(serverId: string, sessionId: string, change: SessionListChange, now = Date.now()): boolean {
    const entries = this.entriesFor(serverId)
    const at = entries.findIndex((entry) => entry.sessionId === sessionId)
    const entry: QueuedSessionListChange = at >= 0 ? entries[at]! : { sessionId, queuedAt: now }
    for (const field of ['settled', 'archived'] as const) {
      const value = change[field]
      if (value === undefined) continue
      if (entry[field] === !value) delete entry[field]
      else entry[field] = value
    }
    const isEmpty = entry.settled === undefined && entry.archived === undefined
    if (at >= 0 && isEmpty) entries.splice(at, 1)
    else if (at < 0 && !isEmpty) entries.push(entry)
    return this.write(serverId, entries)
  }

  pending(serverId: string, sessionId: string): QueuedSessionListChange | undefined {
    return this.entriesFor(serverId).find((entry) => entry.sessionId === sessionId)
  }

  entriesFor(serverId: string): QueuedSessionListChange[] {
    let raw: string | null
    try {
      raw = this.storage().getItem(KEY_PREFIX + serverId)
    } catch {
      return []
    }
    if (!raw) return []
    try {
      const decoded = queueSchema.safeParse(JSON.parse(raw))
      if (decoded.success) return decoded.data.map(({ sessionId, settled, archived, queuedAt }) => {
        const entry: QueuedSessionListChange = { sessionId, queuedAt }
        if (settled !== undefined) entry.settled = settled
        if (archived !== undefined) entry.archived = archived
        return entry
      })
    } catch {}
    this.forgetHost(serverId)
    return []
  }

  take(serverId: string, sessionId: string): QueuedSessionListChange | undefined {
    const entries = this.entriesFor(serverId)
    const at = entries.findIndex((entry) => entry.sessionId === sessionId)
    if (at < 0) return undefined
    const [entry] = entries.splice(at, 1)
    this.write(serverId, entries)
    return entry
  }

  forgetHost(serverId: string): void {
    try {
      this.storage().removeItem(KEY_PREFIX + serverId)
    } catch {}
  }

  private write(serverId: string, entries: QueuedSessionListChange[]): boolean {
    try {
      if (entries.length) this.storage().setItem(KEY_PREFIX + serverId, JSON.stringify(entries))
      else this.storage().removeItem(KEY_PREFIX + serverId)
      return true
    } catch {
      return false
    }
  }
}

export const sessionListOutbox = new SessionListOutbox()
