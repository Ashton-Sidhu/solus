import type { HostApi } from './host-api'
import type { SessionHistoryPage, SessionSubagentRequest } from '@solus/contracts/session-history'

export interface SubagentHistoryState {
  phase: 'idle' | 'loading' | 'ready' | 'error'
  page: SessionHistoryPage
  error?: string
}

const IDLE: SubagentHistoryState = { phase: 'idle', page: { messages: [], before: null } }

export class SubagentHistoryStore {
  private state = IDLE
  private pending: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly api: Pick<HostApi, 'loadSessionSubagent'>,
    private readonly request: Omit<SessionSubagentRequest, 'before'>,
  ) {}

  read = (): SubagentHistoryState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  load(older = false): Promise<void> {
    if (this.pending) return this.pending
    const page = this.state.page
    if (older && !page.before) return Promise.resolve()
    this.set({ phase: 'loading', page })
    this.pending = this.api.loadSessionSubagent({ ...this.request, before: older ? page.before ?? undefined : undefined })
      .then(
        (loaded) => this.set({
          phase: 'ready',
          page: older ? { messages: [...loaded.messages, ...page.messages], before: loaded.before } : loaded,
        }),
        (error) => this.set({ phase: 'error', page, error: error instanceof Error ? error.message : 'Could not read this agent.' }),
      )
      .finally(() => {
        this.pending = null
      })
    return this.pending
  }

  private set(state: SubagentHistoryState): void {
    this.state = state
    for (const listener of this.listeners) listener()
  }
}
