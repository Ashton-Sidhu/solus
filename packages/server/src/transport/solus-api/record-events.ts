import type { PrSyncChange } from '@solus/contracts/providers'
import { actorFor, type Actor } from '../../admission/actor'
import { recordScopeOf, scopeAdmits, standingOf, type Principal } from '../../admission/principal'
import { readableIssueIds, readablePullRequests } from '../../data/links/readable-targets'
import { createLogger } from '../../logger'
import type { ShareChange } from '../../sharing/share-manager'
import type { ClientId } from '../events/client-event-registry'
import type { HostEventPublisher } from '../events/host-event-publisher'

const log = createLogger('server', 'record-events.ts')

interface Reader {
  actor: Actor
  clientIds: ClientId[]
}

/** Sends a record change to the clients of its organization that may read the record. */
export class RecordEvents {
  constructor(
    private readonly events: Pick<HostEventPublisher, 'publish'>,
    private readonly clientIds: () => readonly ClientId[],
    private readonly principalOf: (clientId: ClientId) => Principal | null | undefined,
  ) {}

  async issueChanged(organizationIds: readonly string[], issueId: string): Promise<void> {
    await this.toMembers('issues.invalidated', organizationIds, async ({ actor, clientIds }) => {
      if (!(await readableIssueIds(actor, [issueId])).has(issueId)) return
      await this.events.publish(clientIds, 'issues.invalidated', { issueId })
    })
  }

  async pullRequestsChanged(organizationId: string, change: PrSyncChange): Promise<void> {
    const numbers = [...change.pullRequests.map(({ number }) => number), ...change.missing, ...change.checks.map(({ number }) => number)]
    await this.toMembers('pr.changed', [organizationId], async ({ actor, clientIds }) => {
      const readable = await readablePullRequests(actor, change.repo, numbers)
      if (!readable.size) return
      const visible: PrSyncChange = {
        repo: change.repo,
        pullRequests: change.pullRequests.filter(({ number }) => readable.has(number)),
        missing: change.missing.filter((number) => readable.has(number)),
        checks: change.checks.filter(({ number }) => readable.has(number)),
      }
      if (change.listChanged) visible.listChanged = true
      await this.events.publish(clientIds, 'pr.changed', visible)
    })
  }

  shareChanged({ organizationId, resource, removedUserIds, changedBy }: ShareChange): void {
    const clientIds = this.clientIds().filter((clientId) => {
      const principal = this.principalOf(clientId)
      return !!principal && scopeAdmits(recordScopeOf(principal), organizationId)
    })
    if (clientIds.length) void this.events.publish(clientIds, 'share.changed', { resource, removedUserIds, ...(changedBy && { changedBy }) })
  }

  private async toMembers(eventType: string, organizationIds: readonly string[], send: (reader: Reader) => Promise<void>): Promise<void> {
    await Promise.all(this.membersOf(organizationIds).map((reader) => send(reader).catch((error) => {
      log.warn('record_event_failed', { eventType, error: error instanceof Error ? error.message : String(error) })
    })))
  }

  private membersOf(organizationIds: readonly string[]): Reader[] {
    const readers = new Map<string, Reader>()
    for (const clientId of this.clientIds()) {
      const principal = this.principalOf(clientId)
      if (principal?.kind !== 'org-member' || !organizationIds.includes(principal.organizationId)) continue
      const standing = standingOf(principal) ?? clientId
      const reader = readers.get(standing)
      if (reader) reader.clientIds.push(clientId)
      else readers.set(standing, { actor: actorFor(principal), clientIds: [clientId] })
    }
    return [...readers.values()]
  }
}
