import type { InsightPullState } from '@solus/contracts/observability-types'
import type { WorkspaceInsightPage, WorkspaceInsightQuery, WorkspaceInsightTree } from '@solus/contracts/solus-api'
import { insightIdentity } from '../data/insights/api-turns'
import { newestPulledTurnStart, pulledTurnAwaitingTree, writePulledTree, writePulledTurns } from '../data/insights/pulled-turns'
import { createLogger } from '../logger'

const log = createLogger('main', 'insight-pull')


export const PULL_OVERLAP_MS = 6 * 60 * 60 * 1000
const FIRST_PULL_MS = 31 * 24 * 60 * 60 * 1000
const PULL_INTERVAL_MS = 30_000
const PAGE_LIMIT = 200

export interface InsightSource {
  listInsights(query: WorkspaceInsightQuery): Promise<WorkspaceInsightPage>
  getInsightSpans(insightId: string): Promise<WorkspaceInsightTree>
}

export interface InsightPullDeps {
  userId: () => string | null
  hostId: () => string | null
  organizations: () => string[]
  source: (userId: string, organizationId: string) => Promise<InsightSource>
  onChange?: (state: InsightPullState) => void
  now?: () => number
}

export class InsightPull {
  private running: Promise<void> | null = null
  private lastPullAt = 0
  private lastError: string | null = null

  constructor(private readonly deps: InsightPullDeps) {}

  state(): InsightPullState {
    return { pulling: this.running !== null, error: this.lastError }
  }

  request(): Promise<void> {
    if (this.running) return this.running
    const userId = this.deps.userId()
    if (!userId) return Promise.resolve()
    const organizations = this.deps.organizations()
    if (organizations.length === 0) return Promise.resolve()
    if (this.now() - this.lastPullAt < PULL_INTERVAL_MS) return Promise.resolve()
    this.running = this.pull(userId, organizations).finally(() => {
      this.lastPullAt = this.now()
      this.running = null
      this.deps.onChange?.(this.state())
    })
    this.deps.onChange?.(this.state())
    return this.running
  }

  async fetchTree(traceId: string): Promise<boolean> {
    const userId = this.deps.userId()
    const pulled = pulledTurnAwaitingTree(traceId)
    if (!userId || !pulled) return false
    const api = await this.deps.source(userId, pulled.organizationId)
    const tree = await api.getInsightSpans(insightIdentity(pulled.hostId, traceId))
    writePulledTree(pulled.organizationId, pulled.hostId, tree)
    log.info('insight_tree_pulled', { traceId, hostId: pulled.hostId, spans: tree.spans.length })
    return true
  }

  private async pull(userId: string, organizations: string[]): Promise<void> {
    const errors: string[] = []
    for (const organizationId of organizations) {
      try {
        await this.pullOrganization(userId, organizationId)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push(message)
        log.warn('insight_pull_failed', { organizationId, error: message })
      }
    }
    this.lastError = errors[0] ?? null
  }

  private async pullOrganization(userId: string, organizationId: string): Promise<void> {
    const api = await this.deps.source(userId, organizationId)
    const ownHostId = this.deps.hostId()
    const until = this.now()
    const newest = newestPulledTurnStart(organizationId)
    const since = Math.max(until - FIRST_PULL_MS + 1, newest === null ? 0 : newest - PULL_OVERLAP_MS)
    let cursor: string | undefined
    let written = 0
    do {
      const page = await api.listInsights({ limit: PAGE_LIMIT, userId, since: new Date(since).toISOString(), until: new Date(until).toISOString(), cursor })
      written += writePulledTurns(organizationId, page.items.filter((turn) => turn.hostId !== ownHostId))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    if (written > 0) log.info('insight_turns_pulled', { organizationId, written })
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
