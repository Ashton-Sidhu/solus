import { sessionFeedHistoryOptions } from '@solus/contracts/session-feed-item'
import { createLogger } from '../../logger'
import { isApiMode } from '../../host/api-mode'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionRuntime', 'history-prewarm.ts')

const FIRST_PAGE_TURN_LIMITS = [10, 5]
const RECENT_SESSIONS = 36
const IMMEDIATE_PREWARM = 4
const OPEN_PREWARM_TARGET = 16
const COMPLETED_PREWARM_TARGET = 16
const CONCURRENCY = 2
const IDLE_STEP_MS = 150
const AFTER_TURN_MS = 1000

export interface PrewarmCandidate {
  sessionId: string
  settled: boolean
}

export function selectPrewarmSessionIds(candidates: readonly PrewarmCandidate[]): string[] {
  const open: string[] = []
  const completed: string[] = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (seen.has(candidate.sessionId)) continue
    seen.add(candidate.sessionId)
    if (candidate.settled) completed.push(candidate.sessionId)
    else open.push(candidate.sessionId)
  }
  const selected = [
    ...open.slice(0, OPEN_PREWARM_TARGET),
    ...completed.slice(0, COMPLETED_PREWARM_TARGET),
  ]
  if (selected.length < RECENT_SESSIONS) {
    for (const id of [...open.slice(OPEN_PREWARM_TARGET), ...completed.slice(COMPLETED_PREWARM_TARGET)]) {
      selected.push(id)
      if (selected.length >= RECENT_SESSIONS) break
    }
  }
  return selected
}

export class HistoryPrewarm {
  private readonly warming = new Set<string>()

  constructor(private readonly rt: SessionRuntime) {}

  async warm(sessionIds: readonly string[], afterTurn = false): Promise<void> {
    if (isApiMode()) return
    const queue = sessionIds.slice(0, RECENT_SESSIONS).filter((sessionId) => !this.warming.has(sessionId))
    if (!queue.length) return
    for (const sessionId of queue) this.warming.add(sessionId)
    const startedAt = performance.now()
    const sessionCount = queue.length
    const immediate = queue.splice(0, IMMEDIATE_PREWARM)
    const warmOne = async (sessionId: string) => {
      try {
        await this.warmSession(sessionId, afterTurn)
      } catch (error) {
        log.warn('history_prewarm_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
      } finally {
        this.warming.delete(sessionId)
      }
    }
    const immediateWorker = async () => {
      for (let sessionId = immediate.shift(); sessionId; sessionId = immediate.shift()) {
        await new Promise((resolve) => setImmediate(resolve))
        await warmOne(sessionId)
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, immediate.length) }, immediateWorker))
    for (const sessionId of queue) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, IDLE_STEP_MS)
        timer.unref?.()
      })
      await warmOne(sessionId)
    }
    log.info('history_prewarmed', { sessionCount, durationMs: performance.now() - startedAt })
  }

  afterTurn(sessionId: string): void {
    if (isApiMode()) return
    setTimeout(() => void this.warm([sessionId], true), AFTER_TURN_MS).unref?.()
  }

  private async warmSession(sessionId: string, afterTurn: boolean): Promise<void> {
    const meta = await this.rt.history.getSessionInfo(sessionId)
    if (!meta) return
    for (const turnLimit of FIRST_PAGE_TURN_LIMITS) {
      await this.rt.history.loadSessionPage({
        sessionId,
        provider: meta.provider,
        projectPath: meta.cwd || undefined,
        turnLimit,
        ...sessionFeedHistoryOptions,
        // Reuse the second warm read for mobile after a turn. Keep startup reads shallow.
        compactTurns: afterTurn && turnLimit === 5,
        knownHistoryBlocks: [],
      })
    }
  }
}
