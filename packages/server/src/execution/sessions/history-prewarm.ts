import { sessionFeedHistoryOptions } from '@solus/contracts/session-feed-item'
import { createLogger } from '../../logger'
import { isApiMode } from '../../host/api-mode'
import type { SessionRuntime } from '../session-runtime'

const log = createLogger('SessionRuntime', 'history-prewarm.ts')

const FIRST_PAGE_TURN_LIMITS = [5, 10]
const RECENT_SESSIONS = 10
const CONCURRENCY = 2
const AFTER_TURN_MS = 1000

export class HistoryPrewarm {
  private readonly warming = new Set<string>()

  constructor(private readonly rt: SessionRuntime) {}

  async warm(sessionIds: readonly string[]): Promise<void> {
    if (isApiMode()) return
    const queue = sessionIds.slice(0, RECENT_SESSIONS).filter((sessionId) => !this.warming.has(sessionId))
    for (const sessionId of queue) this.warming.add(sessionId)
    const worker = async () => {
      for (let sessionId = queue.shift(); sessionId; sessionId = queue.shift()) {
        await new Promise((resolve) => setImmediate(resolve))
        try {
          await this.warmSession(sessionId)
        } catch (error) {
          log.warn('history_prewarm_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
        } finally {
          this.warming.delete(sessionId)
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  }

  afterTurn(sessionId: string): void {
    if (isApiMode()) return
    setTimeout(() => void this.warm([sessionId]), AFTER_TURN_MS).unref?.()
  }

  private async warmSession(sessionId: string): Promise<void> {
    const startedAt = performance.now()
    const meta = await this.rt.history.getSessionInfo(sessionId)
    if (!meta) return
    for (const turnLimit of FIRST_PAGE_TURN_LIMITS) {
      await this.rt.history.loadSessionPage({
        sessionId,
        provider: meta.provider,
        projectPath: meta.cwd || undefined,
        turnLimit,
        ...sessionFeedHistoryOptions,
        knownHistoryBlocks: [],
      })
    }
    log.info('history_prewarmed', { sessionId, provider: meta.provider, durationMs: performance.now() - startedAt })
  }
}
