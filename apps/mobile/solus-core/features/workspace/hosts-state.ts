import { isWaitingForHost } from '@solus/client-core/host-readiness'
import { sameItems } from '@solus/client-core/keep-equal'
import type { HostRegistry } from '../hosts/host-registry'
import type { HostThreadsState, ThreadDirectory } from '../threads/thread-directory'
import { Listeners } from '../../lib/listeners'
import type { HostRow, HostRows } from './host-rows'

export type NetworkReachability = 'online' | 'offline' | 'unknown'

export interface HostsSummary {
  readonly isLoading: boolean
  readonly network: NetworkReachability
  readonly hostCount: number
  readonly hasReadyHost: boolean
  readonly waitingHosts: readonly HostRow[]
  readonly problem: string | null
  readonly hasSessionList: boolean
  readonly isSessionListPending: boolean
  readonly isSessionListSyncing: boolean
  readonly sessionListError: string | null
}

export interface HostsStateDeps {
  hostRows: Pick<HostRows, 'rows' | 'changes'>
  registry: Pick<HostRegistry, 'listState' | 'directoryState' | 'changes'>
  threads: Pick<ThreadDirectory, 'stateOf' | 'changes'>
  network: { status(): NetworkReachability; subscribe(listener: () => void): () => void }
}

export function isWaitingForSessionList(state: HostThreadsState): boolean {
  return (
    state.kind === 'idle' ||
    state.kind === 'loading' ||
    (state.kind === 'loaded' && state.value.indexing && state.value.threads.length === 0)
  )
}

export function isWaitingForSessions(summary: HostsSummary): boolean {
  return summary.network !== 'offline' && (summary.waitingHosts.length > 0 || summary.isSessionListSyncing)
}

export class HostsState {
  readonly changes = new Listeners()
  private shown: HostsSummary
  private startup: { error: string | null } | null = null
  private seenRows: readonly HostRow[] | null = null
  private seenLists: readonly HostThreadsState[] = []

  constructor(private readonly deps: HostsStateDeps) {
    this.shown = this.read()
    deps.hostRows.changes.subscribe(() => this.follow())
    deps.registry.changes.subscribe(() => this.follow())
    deps.network.subscribe(() => this.follow())
    deps.threads.changes.subscribe(() => {
      if (!this.hasSameLists()) this.follow()
    })
  }

  summary = (): HostsSummary => this.shown

  settleStartup(error: string | null): void {
    this.startup = { error }
    this.follow()
  }

  private hasSameLists(): boolean {
    const rows = this.deps.hostRows.rows()
    return rows === this.seenRows && rows.every((row, index) => this.deps.threads.stateOf(row.hostId) === this.seenLists[index])
  }

  private follow(): void {
    const next = this.read()
    const held = this.shown
    if (
      next.isLoading === held.isLoading &&
      next.network === held.network &&
      next.hostCount === held.hostCount &&
      next.hasReadyHost === held.hasReadyHost &&
      sameItems(next.waitingHosts, held.waitingHosts) &&
      next.problem === held.problem &&
      next.hasSessionList === held.hasSessionList &&
      next.isSessionListPending === held.isSessionListPending &&
      next.isSessionListSyncing === held.isSessionListSyncing &&
      next.sessionListError === held.sessionListError
    ) return
    this.shown = next
    this.changes.notify()
  }

  private read(): HostsSummary {
    const { hostRows, registry, threads, network } = this.deps
    const rows = hostRows.rows()
    const lists = rows.map((row) => threads.stateOf(row.hostId))
    this.seenRows = rows
    this.seenLists = lists
    const reach = network.status()
    let hasSessionList = false
    let isSessionListPending = false
    let isSessionListSyncing = false
    let sessionListError = this.startup?.error ?? null
    rows.forEach((row, index) => {
      const list = lists[index]!
      const value = list.kind === 'loaded' ? list.value : list.kind === 'idle' ? null : list.previous
      const isIndexing = value?.indexing === true && value.threads.length === 0
      hasSessionList ||= value !== null && !isIndexing
      const isWaiting = isWaitingForSessionList(list)
      isSessionListPending ||= isWaiting && (row.readiness === 'ready' || isWaitingForHost(row.readiness))
      isSessionListSyncing ||= isWaiting && row.readiness === 'ready'
      if (list.kind === 'error') sessionListError ??= list.message
    })
    return {
      isLoading: this.startup === null && (registry.listState() === 'loading' || registry.directoryState() === 'loading'),
      network: reach,
      hostCount: rows.length,
      hasReadyHost: reach !== 'offline' && rows.some((row) => row.readiness === 'ready'),
      waitingHosts: rows.filter((row) => isWaitingForHost(row.readiness)),
      problem: rows.find((row) => row.problem !== null)?.problem ?? null,
      hasSessionList,
      isSessionListPending,
      isSessionListSyncing,
      sessionListError,
    }
  }
}
