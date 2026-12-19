import { sameItems } from '@solus/client-core/keep-equal'
import { Listeners } from '../../lib/listeners'
import type { KeyValueStore } from '../../platform/ports'
import { PULL_REQUEST_LIST_FILTERS_KEY, readPullRequestListPreferences, type PullRequestListPreferences } from '../workspace/list-preferences'
import { pullRequestRows, type PullRequestRow } from './lib/pull-request-list'
import type { HostPullRequests } from './pull-request-directory'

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

export class PullRequestListSelection {
  private heldRows: readonly PullRequestRow[] = []
  private rowsFrom: readonly { hostId: string; listing: HostPullRequests | null }[] = []

  rows(listings: readonly { hostId: string; listing: HostPullRequests | null }[]): readonly PullRequestRow[] {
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
