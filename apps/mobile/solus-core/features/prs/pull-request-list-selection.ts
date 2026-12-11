import { sameItems } from '@solus/client-core/keep-equal'
import { shownValue, type LoadState } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import type { KeyValueStore } from '../../platform/ports'
import { PULL_REQUEST_LIST_FILTERS_KEY, readPullRequestListPreferences, type PullRequestListPreferences } from '../workspace/list-preferences'
import { pullRequestRows, type PullRequestRow } from './lib/pull-request-list'
import type { HostPullRequests, PullRequestDirectory, PullRequestListFilter } from './pull-request-directory'

const PROJECT_KEY = 'solus.mobile.pullRequestListProject'

export class PullRequestListSettings {
  readonly changes = new Listeners()
  private preferences: PullRequestListPreferences
  private projectId: string | null

  constructor(private readonly storage: KeyValueStore) {
    this.preferences = readPullRequestListPreferences(storage)
    this.projectId = storage.getItem(PROJECT_KEY)
  }

  current = (): PullRequestListPreferences => this.preferences

  solusProjectId = (): string | null => this.projectId

  set(preferences: PullRequestListPreferences, solusProjectId: string | null = this.projectId): void {
    const projectId = preferences.project ? null : solusProjectId
    if (preferences === this.preferences && projectId === this.projectId) return
    this.preferences = preferences
    this.projectId = projectId
    this.storage.setItem(PULL_REQUEST_LIST_FILTERS_KEY, JSON.stringify(preferences))
    if (projectId === null) this.storage.removeItem(PROJECT_KEY)
    else this.storage.setItem(PROJECT_KEY, projectId)
    this.changes.notify()
  }
}

export interface HostListRead {
  hostId: string
  state: LoadState<HostPullRequests>
}

export class PullRequestListSelection {
  private heldHosts: readonly HostListRead[] = []
  private heldRows: readonly PullRequestRow[] = []
  private rowsFrom: readonly { hostId: string; listing: HostPullRequests | null }[] = []

  constructor(private readonly directory: Pick<PullRequestDirectory, 'lists' | 'listKey'>) {}

  hosts(hostIds: readonly string[], filter: PullRequestListFilter): readonly HostListRead[] {
    const held = this.heldHosts
    const stateOf = (hostId: string) => this.directory.lists.stateOf(this.directory.listKey(hostId, filter))
    const isSame = held.length === hostIds.length
      && hostIds.every((hostId, index) => held[index]!.hostId === hostId && held[index]!.state === stateOf(hostId))
    if (!isSame) this.heldHosts = hostIds.map((hostId) => ({ hostId, state: stateOf(hostId) }))
    return this.heldHosts
  }

  rows(hostIds: readonly string[], filter: PullRequestListFilter): readonly PullRequestRow[] {
    const listings = this.hosts(hostIds, filter).map(({ hostId, state }) => ({ hostId, listing: shownValue(state) }))
    const from = this.rowsFrom
    const isSame = listings.length === from.length
      && listings.every((entry, index) => entry.hostId === from[index]!.hostId && entry.listing === from[index]!.listing)
    if (isSame) return this.heldRows
    this.rowsFrom = listings
    const rows = pullRequestRows(listings, this.heldRows)
    if (!sameItems(rows, this.heldRows)) this.heldRows = rows
    return this.heldRows
  }
}
