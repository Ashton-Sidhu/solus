import { sameItems } from '@solus/client-core/keep-equal'
import { pullRequestRows, type PullRequestRow } from './lib/pull-request-list'
import type { HostPullRequests, PullRequestDirectory } from './pull-request-directory'
import { shownValue, type LoadState } from './pull-request-reads'

export interface HostListRead {
  hostId: string
  state: LoadState<HostPullRequests>
}

export class PullRequestListSelection {
  private heldHosts: readonly HostListRead[] = []
  private heldRows: readonly PullRequestRow[] = []
  private rowsFrom: readonly { hostId: string; listing: HostPullRequests | null }[] = []

  constructor(private readonly directory: Pick<PullRequestDirectory, 'hostOf'>) {}

  hosts(hostIds: readonly string[]): readonly HostListRead[] {
    const held = this.heldHosts
    const isSame = held.length === hostIds.length
      && hostIds.every((hostId, index) => held[index]!.hostId === hostId && held[index]!.state === this.directory.hostOf(hostId))
    if (!isSame) this.heldHosts = hostIds.map((hostId) => ({ hostId, state: this.directory.hostOf(hostId) }))
    return this.heldHosts
  }

  rows(hostIds: readonly string[]): readonly PullRequestRow[] {
    const listings = this.hosts(hostIds).map(({ hostId, state }) => ({ hostId, listing: shownValue(state) }))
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
