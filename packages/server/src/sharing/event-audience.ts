import type { AttentionEntry } from '@solus/contracts/attention-types'
import type { HostEvent } from '@solus/contracts/host-events'
import type { ShareResource } from '@solus/contracts/sharing'
import { actorFor, ownerKeyOf } from '../admission/actor'
import { isHostOwner, readsWholeDisk, type Principal } from '../admission/principal'
import { permissionsFor } from '../admission/access-policy'
import { permissionsAllow } from '@solus/contracts/permissions'
import type { ShareManager } from './share-manager'
import { browserPageVisibleTo, ownsBrowserPage } from '../browser/page-audience'

export async function eventVisibleTo(principal: Principal, event: HostEvent, shares: ShareManager): Promise<boolean> {
  if (event.type === 'host.pairApprovalsChanged') return permissionsAllow(permissionsFor(principal), 'host.local.reach')
  const personal = await personalEventVisibleTo(principal, event)
  if (personal !== null) return personal
  if (readsWholeDisk(principal)) return true
  if (principal.kind === 'runner') return false
  const resource = eventResource(event)
  if (event.type === 'share.changed') {
    if (await shares.roleFor(principal, event.payload.resource) !== 'none') return true
    return principal.kind === 'org-member' && event.payload.removedUserIds.includes(principal.userId)
  }
  if (principal.kind === 'guest') {
    if (event.type === 'device.stateChanged' || event.type === 'device.surfaceRequested') return false
    if (event.type === 'issues.invalidated' || event.type === 'issues.sourcesChanged') return false
    return resource !== null && await shares.roleFor(principal, resource) !== 'none'
  }
  const owned = ownedResourceOf(event)
  if (owned) return await shares.roleFor(principal, owned) !== 'none'
  if (!resource) return !GUEST_ONLY_HIDDEN.has(event.type) || principal.kind === 'org-member'
  return await shares.roleFor(principal, resource) !== 'none'
}

function ownedResourceOf(event: HostEvent): { kind: 'automation' | 'webhook'; id: string } | null {
  if (event.type === 'automation.changed' && event.payload.kind !== 'deleted') return { kind: 'automation', id: event.payload.automation.id }
  if (event.type === 'webhook.changed' && event.payload.kind !== 'deleted') return { kind: 'webhook', id: event.payload.webhook.id }
  if (event.type === 'webhook.delivery') return { kind: 'webhook', id: event.payload.webhookId }
  return null
}

function personalEventVisibleTo(principal: Principal, event: HostEvent): boolean | Promise<boolean> | null {
  if (event.type === 'browser.profilesChanged' || event.type === 'browser.libraryChanged') return principal.kind !== 'system' && ownerKeyOf(actorFor(principal)) === event.payload.ownerKey
  if (event.type === 'browser.pageChanged') return browserPageVisibleTo(principal, event.payload.page)
  if (event.type === 'browser.surfaceRequested') return ownsBrowserPage(principal, event.payload)
  if (event.type === 'connection.memberWorkspaceReady') return principal.kind === 'org-member' && principal.userId === event.payload.userId
  if (event.type === 'apps.changed' || event.type === 'apps.dataChanged' || event.type === 'apps.activity' || event.type === 'apps.signalOccurred') return principal.kind === 'system' || isHostOwner(principal)
  // The vault is the machine owner's (docs/plans/password-vault.md decision 1).
  if (event.type === 'vault.changed') return principal.kind === 'system' || isHostOwner(principal)
  if (event.type === 'host.addressSharingChanged') return principal.kind === 'system' || isHostOwner(principal)
  return null
}

export async function attentionVisibleTo(principal: Principal, entries: readonly AttentionEntry[], shares: ShareManager): Promise<AttentionEntry[]> {
  if (readsWholeDisk(principal)) return [...entries]
  if (principal.kind === 'runner') return []
  const visible = await Promise.all(entries.map(async (entry) => await shares.roleFor(principal, { kind: 'session', id: entry.sessionId }) !== 'none'))
  return entries.filter((_entry, index) => visible[index])
}

const GUEST_ONLY_HIDDEN = new Set<HostEvent['type']>([
  'device.stateChanged',
  'session.indexChanged',
  'attention.snapshotChanged',
  'issues.invalidated',
  'issues.sourcesChanged',
  'projects.changed',
  'sharedProjects.changed',
  'folders.changed',
  'outbox.changed',
  'config.changed',
  'usage.limitsChanged',
  'host.telemetry',
  'host.loadChanged',
  'runningServers.changed',
  'metrics.turnsChanged',
  'metrics.insightPullChanged',
  'host.presenceChanged',
  'host.uplinkStatusChanged',
  'host.accountChanged',
  'integration.changed',
])

export function eventResource(event: HostEvent): ShareResource | null {
  switch (event.type) {
    case 'session.eventReceived':
    case 'session.errorReceived':
    case 'session.forkCreated':
    case 'session.providerChanged':
    case 'session.titleChanged':
    case 'session.pullRequestsChanged':
    case 'session.issuesChanged':
    case 'session.artifactsChanged':
    case 'session.digestChanged':
    case 'session.turnSnapshotsChanged':
    case 'session.stateChanged':
    case 'session.viewChanged':
    case 'session.readStateChanged':
    case 'session.suggestionsChanged':
    case 'session.transcriptChanged':
    case 'session.cloudCopyChanged':
    case 'session.executionChanged':
    case 'exchange.updated':
    case 'session.statusChanged':
    case 'session.activityChanged':
    case 'session.presenceChanged':
    case 'device.surfaceRequested':
    case 'mcpTask.changed':
    case 'integration.resourceWatchChanged':
      return { kind: 'session', id: event.payload.sessionId }
    case 'works.changed':
      return { kind: 'work', id: event.payload.workId }
    case 'workReviews.changed':
    case 'workLive.update':
    case 'workLive.awareness':
    case 'workLive.state':
    case 'work.presenceChanged':
      return { kind: 'work', id: event.payload.workId }
    case 'annotations.changed':
      return event.payload.kind === 'work'
        ? { kind: 'work', id: event.payload.targetId }
        : { kind: 'session', id: event.payload.targetId.split('__')[0] ?? event.payload.targetId }
    case 'metrics.turnsChanged':
      return event.payload.sessionId ? { kind: 'session', id: event.payload.sessionId } : null
    case 'share.changed':
      return event.payload.resource
    default:
      return null
  }
}
