import type { SessionTree } from '@solus/contracts/session-digest'
import type { HostApi } from './host-api'
import type { HostEventSubscriber } from './host-event-subscriber'

export interface SessionTreeView {
  tree: SessionTree | null
  loading: boolean
  stale: boolean
}

export const EMPTY_SESSION_TREE_VIEW: SessionTreeView = { tree: null, loading: true, stale: false }

export interface SessionTreeWatchOptions {
  api: Pick<HostApi, 'sessionTree'>
  events: HostEventSubscriber
  sessionId: string
  onChange: (view: SessionTreeView) => void
}

const REFRESH_DEBOUNCE_MS = 300

export class SessionTreeWatch {
  private view: SessionTreeView = EMPTY_SESSION_TREE_VIEW
  private stopEvents: (() => void)[] = []
  private reading = false
  private readAgain = false
  private debounceTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly options: SessionTreeWatchOptions) {}

  start(): void {
    if (this.running) return
    const { events, sessionId } = this.options
    const named = (payload: { sessionId: string }) => {
      if (payload.sessionId === sessionId) this.scheduleRefresh()
    }
    this.stopEvents = [
      events.subscribe('session.digestChanged', named),
      events.subscribe('session.artifactsChanged', named),
      events.subscribe('session.titleChanged', ({ sessionId: renamed }) => {
        if (this.listsSession(renamed)) this.scheduleRefresh()
      }),
      events.subscribe('works.changed', ({ workId }) => {
        if (this.listsWork(workId)) this.scheduleRefresh()
      }),
    ]
    void this.refresh()
  }

  stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    for (const stop of this.stopEvents) stop()
    this.stopEvents = []
  }

  private scheduleRefresh(): void {
    if (!this.running) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.refresh()
    }, REFRESH_DEBOUNCE_MS)
  }

  async refresh(): Promise<void> {
    if (!this.running) return
    if (this.reading) {
      this.readAgain = true
      return
    }
    this.reading = true
    try {
      const tree = await this.options.api.sessionTree(this.options.sessionId)
      if (this.running) this.update({ tree, loading: false, stale: false })
    } catch {
      if (this.running) this.update({ loading: false, stale: true })
    } finally {
      this.reading = false
      if (this.readAgain) {
        this.readAgain = false
        void this.refresh()
      }
    }
  }

  private get running(): boolean {
    return this.stopEvents.length > 0
  }

  private listsWork(workId: string): boolean {
    return !!this.view.tree?.nodes.some((node) => node.artifacts.some((artifact) => artifact.kind === 'work' && artifact.workId === workId))
  }

  private listsSession(sessionId: string): boolean {
    const tree = this.view.tree
    return !!tree && (tree.nodes.some((node) => node.record.sessionId === sessionId)
      || tree.relations?.some((relation) => relation.sessionId === sessionId) === true)
  }

  private update(change: Partial<SessionTreeView>): void {
    this.view = { ...this.view, ...change }
    this.options.onChange(this.view)
  }
}
