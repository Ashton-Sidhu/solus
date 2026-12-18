import { existsSync, readFileSync } from 'fs'
import { mkdir, rename, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { z } from 'zod'
import { dataDir } from '../platform/paths'
import { createLogger } from '../logger'
import type { SessionStatus } from '@solus/contracts/types'
import type { AttentionEntry, AttentionKind } from '@solus/contracts/attention-types'
import type { SessionAttentionChange, SessionAttentionEvent } from './session-attention'

const log = createLogger('attention', 'attention-service.ts')

const MAX_ENTRIES = 200

export const FINISHED_CONFIRM_MS = 5_000

type Schedule = (run: () => void, delayMs: number) => () => void

const scheduleTimeout: Schedule = (run, delayMs) => {
  const timer = setTimeout(run, delayMs)
  timer.unref?.()
  return () => clearTimeout(timer)
}

function defaultStatePath(): string {
  return join(dataDir(), 'state', 'attention.json')
}

interface AttentionFile {
  version: 1
  entries: Record<string, AttentionEntry>
}

const attentionFileSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), z.object({
    sessionId: z.string(),
    kind: z.enum(['needs_approval', 'question', 'finished', 'failed']),
    since: z.number(),
    summary: z.string(),
    projectKey: z.string().optional(),
    silent: z.literal(true).optional(),
  })),
})

export type AttentionAction =
  | { type: 'set'; kind: AttentionKind | 'plan_ready' }
  | { type: 'resolve' }
  | { type: 'ignore' }

export function attentionActionForStatus(
  status: SessionStatus,
  pending: 'permission' | 'question' | null,
): AttentionAction {
  switch (status) {
    case 'awaiting_input':
      if (pending === 'question') return { type: 'set', kind: 'question' }
      if (pending === 'permission') return { type: 'set', kind: 'needs_approval' }
      return { type: 'ignore' }
    case 'awaiting_plan':
      return { type: 'set', kind: 'plan_ready' }
    case 'completed':
      return { type: 'set', kind: 'finished' }
    case 'background':
      return { type: 'ignore' }
    case 'failed':
    case 'dead':
      return { type: 'set', kind: 'failed' }
    case 'running':
    case 'connecting':
    case 'idle':
    case 'interrupted':
      return { type: 'resolve' }
    default:
      return { type: 'ignore' }
  }
}

interface AttentionInput extends Omit<AttentionEntry, 'since'> {
  since?: number
  event: SessionAttentionEvent
}

export type AttentionChangeListener = (entries: AttentionEntry[]) => void

export class AttentionService {
  private entries = new Map<string, AttentionEntry>()
  private listener: AttentionChangeListener | null = null
  private sessionListener: ((change: SessionAttentionChange) => void) | null = null
  private readonly statePath: string
  private readonly pendingFinished = new Map<string, { input: AttentionInput; cancel: () => void }>()

  constructor(statePath: string = defaultStatePath(), private readonly schedule: Schedule = scheduleTimeout) {
    this.statePath = statePath
    this._load()
  }

  onChange(listener: AttentionChangeListener): void {
    this.listener = listener
  }

  onSessionChange(listener: (change: SessionAttentionChange) => void): void {
    this.sessionListener = listener
  }

  list(): AttentionEntry[] {
    return [...this.entries.values()].sort((a, b) => b.since - a.since)
  }

  get(sessionId: string): AttentionEntry | undefined {
    return this.entries.get(sessionId)
  }

  viewedResult(agentSessionId: string, sessionId: string, viewedAt: number): AttentionEntry | SessionAttentionEvent | undefined {
    const pending = this.pendingFinished.get(agentSessionId)?.input
    if (pending) {
      if (pending.event.sessionId === sessionId && pending.since !== undefined && pending.since <= viewedAt) return pending.event
      return
    }
    const entry = this.entries.get(agentSessionId)
    if (entry?.sessionId !== sessionId || entry.since > viewedAt) return
    if (entry.kind === 'failed' || entry.kind === 'finished') return entry
  }

  set(input: AttentionInput): void {
    this.cancelPendingFinished(input.sessionId)
    this._tellSession({ type: 'set', sessionId: input.event.sessionId, event: input.event, silent: !!input.silent })
    const existing = this.entries.get(input.sessionId)
    if (
      existing &&
      existing.sessionId === input.event.sessionId &&
      existing.kind === input.kind &&
      existing.summary === input.summary &&
      existing.projectKey === input.projectKey &&
      existing.silent === input.silent
    ) {
      return
    }
    const entry: AttentionEntry = {
      sessionId: input.event.sessionId,
      kind: input.kind,
      since: existing?.sessionId === input.event.sessionId && existing.kind === input.kind ? existing.since : input.since ?? Date.now(),
      summary: input.summary,
    }
    if (input.projectKey) entry.projectKey = input.projectKey
    if (input.silent) entry.silent = true
    this.entries.set(input.sessionId, entry)
    this._evictOverflow()
    this._persist()
    this._emit()
  }

  planReady(event: SessionAttentionEvent): void {
    this._tellSession({ type: 'set', sessionId: event.sessionId, event, silent: false })
  }

  requestsChanged(sessionId: string): void {
    this._tellSession({ type: 'cleared', sessionId })
  }

  resolve(agentSessionId: string, sessionId: string, type: 'cleared' | 'viewed' = 'cleared'): void {
    this.cancelPendingFinished(agentSessionId)
    this._tellSession({ type, sessionId })
    if (!this.entries.delete(agentSessionId)) return
    this._persist()
    this._emit()
  }

  confirmFinished(input: Omit<AttentionInput, 'kind'>): void {
    if (this.pendingFinished.has(input.sessionId)) return
    const since = Date.now()
    const finished: AttentionInput = { ...input, kind: 'finished', since, event: { ...input.event, finishedAt: since } }
    const cancel = this.schedule(() => {
      this.pendingFinished.delete(input.sessionId)
      this.set(finished)
    }, FINISHED_CONFIRM_MS)
    this.pendingFinished.set(input.sessionId, { input: finished, cancel })
  }

  dispose(): void {
    const pending = [...this.pendingFinished.values()]
    for (const { input } of pending) this.set(input)
  }

  private cancelPendingFinished(sessionId: string): void {
    const pending = this.pendingFinished.get(sessionId)
    if (!pending) return
    this.pendingFinished.delete(sessionId)
    pending.cancel()
  }

  private _evictOverflow(): void {
    const overflow = this.entries.size - MAX_ENTRIES
    if (overflow <= 0) return
    const oldest = [...this.entries].sort((a, b) => a[1].since - b[1].since).slice(0, overflow)
    for (const [agentSessionId] of oldest) this.entries.delete(agentSessionId)
  }

  private _tellSession(change: SessionAttentionChange): void {
    try {
      this.sessionListener?.(change)
    } catch (err) {
      log.error('session_attention_listener_failed', { error: err instanceof Error ? err.message : String(err) })
    }
  }

  private _emit(): void {
    try {
      this.listener?.(this.list())
    } catch (err) {
      log.error('attention_changed_listener_failed', { error: err instanceof Error ? err.message : String(err) })
    }
  }

  private _load(): void {
    if (!existsSync(this.statePath)) return
    try {
      const parsed = attentionFileSchema.parse(JSON.parse(readFileSync(this.statePath, 'utf8')))
      for (const [agentSessionId, entry] of Object.entries(parsed.entries)) {
        this.entries.set(agentSessionId, entry)
      }
      this._evictOverflow()
    } catch (err) {
      log.error('attention_state_load_failed', { error: err instanceof Error ? err.message : String(err) })
    }
  }

  private persistDirty = false
  private pendingPersist: Promise<void> | null = null

  async flushPersist(): Promise<void> {
    while (this.pendingPersist) await this.pendingPersist
  }

  private _persist(): void {
    this.persistDirty = true
    if (this.pendingPersist) return
    this.pendingPersist = (async () => {
      while (this.persistDirty) {
        this.persistDirty = false
        try {
          await mkdir(dirname(this.statePath), { recursive: true })
          const body: AttentionFile = { version: 1, entries: Object.fromEntries(this.entries) }
          const tempPath = `${this.statePath}.tmp`
          await writeFile(tempPath, JSON.stringify(body, null, 2), { mode: 0o600 })
          await rename(tempPath, this.statePath)
        } catch (err) {
          log.error('attention_state_persist_failed', { error: err instanceof Error ? err.message : String(err) })
        }
      }
      this.pendingPersist = null
    })()
  }
}
