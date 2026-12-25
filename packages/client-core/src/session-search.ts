import type { HostApi } from './host-api'
import type { SessionRecordSearchQuery, SessionRecordSearchResult } from '@solus/contracts/types'

export interface SessionSearchHome { serverId: string; scope?: { projectRoot: string } | { repositoryKey: string } | { chats: true } }
export interface HostSessionSearchHit { serverId: string; result: SessionRecordSearchResult }
export interface SessionSearchState {
  query: string
  hits: HostSessionSearchHit[]
  total: number
  remaining: number
  indexing: boolean
  loading: boolean
  loadingMore: boolean
  errors: Array<{ serverId: string; message: string }>
}
interface HostPage extends SessionSearchHome { cursor: string | null; read: number; total: number }
const empty = (): SessionSearchState => ({ query: '', hits: [], total: 0, remaining: 0, indexing: false, loading: false, loadingMore: false, errors: [] })
export const SESSION_SEARCH_PAGE_SIZE = 30
const SETTLE_MS = 250

function compareHits(a: HostSessionSearchHit, b: HostSessionSearchHit): number {
  const fromMessages = (hit: HostSessionSearchHit) => hit.result.reason?.field === 'messages' || (!hit.result.reason && !!hit.result.snippet)
  return Number(fromMessages(a)) - Number(fromMessages(b))
    || a.result.rank - b.result.rank
    || b.result.ts - a.result.ts
    || a.result.record.sessionId.localeCompare(b.result.record.sessionId)
    || a.serverId.localeCompare(b.serverId)
}

export function searchFailureSummary(hostLabels: readonly string[]): string {
  return hostLabels.length === 1 ? `${hostLabels[0]} did not answer` : `${hostLabels.length} hosts did not answer: ${hostLabels.join(', ')}`
}

export class SessionSearch {
  state = empty()
  private timer: ReturnType<typeof setTimeout> | null = null
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private orderLocked = false
  private generation = 0
  private pages: HostPage[] = []
  private options: Omit<SessionRecordSearchQuery, 'query' | 'cursor' | 'limit'> = {}
  constructor(
    private readonly apiFor: (serverId: string) => Pick<HostApi, 'sessionRecordSearch'>,
    private readonly changed: () => void,
    private readonly debounceMs = 180,
  ) {}

  search(query: string, homes: readonly SessionSearchHome[], options: typeof this.options = {}): void {
    this.reset()
    const trimmed = query.trim().slice(0, 500)
    if (trimmed.length < 2 && !/^[1-9]$/.test(trimmed) && !(options.namesOnly && /^\p{L}$/u.test(trimmed))) return
    this.options = options
    this.pages = homes.map(home => ({ ...home, cursor: null, read: 0, total: 0 }))
    this.state.query = trimmed
    this.state.loading = true
    this.changed()
    const generation = this.generation
    this.timer = setTimeout(() => {
      this.timer = null
      void Promise.all(this.pages.map(page => this.read(page, generation))).then(() => {
        if (generation !== this.generation) return
        this.lockOrder()
        this.state.loading = false
        this.changed()
      })
    }, this.debounceMs)
  }

  lockOrder(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.settleTimer = null
    this.orderLocked = true
  }

  reset(): void {
    ++this.generation
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.lockOrder()
    this.orderLocked = false
    this.pages = []
    this.state = empty()
    this.changed()
  }

  async loadMore(): Promise<void> {
    if (this.state.loading || this.state.loadingMore || !this.state.remaining) return
    this.state.loadingMore = true
    this.changed()
    const generation = this.generation
    await Promise.all(this.pages.filter(page => page.cursor).map(page => this.read(page, generation)))
    if (generation !== this.generation) return
    this.state.loadingMore = false
    this.changed()
  }

  private async read(page: HostPage, generation: number): Promise<void> {
    const query = this.state.query
    try {
      const answer = await this.apiFor(page.serverId).sessionRecordSearch({ ...this.options, ...page.scope, query, cursor: page.cursor ?? undefined, limit: SESSION_SEARCH_PAGE_SIZE })
      if (generation !== this.generation) return
      page.total = answer.total
      page.cursor = answer.nextCursor
      page.read += answer.results.length
      const seen = new Set(this.state.hits.map(hit => `${hit.serverId}\0${hit.result.record.sessionId}`))
      const added: HostSessionSearchHit[] = []
      for (const result of answer.results) {
        if (result.record.parentSessionId || result.record.delegation) continue
        const key = `${page.serverId}\0${result.record.sessionId}`
        if (!seen.has(key)) { seen.add(key); added.push({ serverId: page.serverId, result }) }
      }
      if (added.length) {
        this.state.hits.push(...added.sort(compareHits))
        if (!this.orderLocked) {
          this.state.hits.sort(compareHits)
          if (!this.settleTimer) this.settleTimer = setTimeout(() => this.lockOrder(), SETTLE_MS)
        }
      }
      this.state.indexing ||= answer.indexing
    } catch (error) {
      if (generation !== this.generation) return
      page.cursor = null
      if (!this.state.errors.some(failure => failure.serverId === page.serverId)) {
        this.state.errors.push({ serverId: page.serverId, message: error instanceof Error ? error.message : String(error) })
      }
    }
    this.state.total = this.pages.reduce((sum, home) => sum + home.total, 0)
    this.state.remaining = this.pages.reduce((sum, home) => sum + (home.cursor ? Math.max(1, home.total - home.read) : 0), 0)
    this.changed()
  }
}
