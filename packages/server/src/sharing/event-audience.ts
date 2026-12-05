import type { AttentionEntry } from '@solus/contracts/attention-types'
import type { HostEvent } from '@solus/contracts/host-events'
import type { ShareResource } from '@solus/contracts/sharing'
import { actorFor, ownerKeyOf } from '../admission/actor'
import { isHostOwner, readsWholeDisk, type Principal } from '../admission/principal'
import { permissionsFor } from '../admission/access-policy'
import { permissionsAllow } from '@solus/contracts/permissions'
import type { ShareManager } from './share-manager'

/**
 * Which host events a connected principal may receive
 * (docs/plans/multiplayer-sharing.md §3.7: list RPCs never return an id the caller
 * cannot open; the same holds for the event stream). The owner and the host itself
 * hear everything. A member hears host-wide facts plus the sessions and works they
 * can open. A guest hears its one resource and nothing about the host.
 *
 * Room events (a session's watchers, a work open live) go through
 * `HostEventPublisher.publishToRoom`: this check runs on a member's first event
 * in the room, and again after any share or task change, not on every event.
 */
export async function eventVisibleTo(principal: Principal, event: HostEvent, shares: ShareManager): Promise<boolean> {
  // Who asks to pair is for the connections that may approve it (docs/plans/add-machine-card.md).
  if (event.type === 'host.pairApprovalsChanged') return permissionsAllow(permissionsFor(principal), 'host.local.reach')
  const personal = personalEventVisibleTo(principal, event)
  if (personal !== null) return personal
  if (readsWholeDisk(principal)) return true
  // A runner writes; it reads nothing back from the people's side.
  if (principal.kind === 'runner') return false
  const resource = eventResource(event)
  if (event.type === 'share.changed') {
    if (await shares.roleFor(principal, event.payload.resource) !== 'none') return true
    // The person whose access was just removed still hears about it once.
    return principal.kind === 'org-member' && event.payload.removedUserIds.includes(principal.userId)
  }
  if (principal.kind === 'guest') {
    // A session share grants no host device access (docs/plans/native-devices.md, D3).
    if (event.type === 'device.stateChanged' || event.type === 'device.surfaceRequested') return false
    // A guest link never reaches a task (docs/plans/provider-owned-tasks.md §4.3).
    if (event.type === 'issues.invalidated' || event.type === 'issues.sourcesChanged') return false
    return resource !== null && await shares.roleFor(principal, resource) !== 'none'
  }
  const owned = ownedResourceOf(event)
  if (owned) return await shares.roleFor(principal, owned) !== 'none'
  if (!resource) return !GUEST_ONLY_HIDDEN.has(event.type) || principal.kind === 'org-member'
  return await shares.roleFor(principal, resource) !== 'none'
}

/**
 * The owned resource an event names: an automation and a webhook are their
 * owner's and the administrators' (docs/plans/access-model.md §4 D4,
 * docs/plans/webhooks.md §2.7). A deletion names only an id, which tells nothing;
 * a client that listed it drops it.
 */
function ownedResourceOf(event: HostEvent): { kind: 'automation' | 'webhook'; id: string } | null {
  if (event.type === 'automation.changed' && event.payload.kind !== 'deleted') return { kind: 'automation', id: event.payload.automation.id }
  if (event.type === 'webhook.changed' && event.payload.kind !== 'deleted') return { kind: 'webhook', id: event.payload.webhook.id }
  if (event.type === 'webhook.delivery') return { kind: 'webhook', id: event.payload.webhookId }
  return null
}

/** For an event about one person only, whether this principal is that person; null for any other event. */
function personalEventVisibleTo(principal: Principal, event: HostEvent): boolean | null {
  // A browser profile is personal (docs/plans/access-model.md §2.3): its owner's
  // connections alone hear of it, the host owner's included only for their own.
  if (event.type === 'browser.profilesChanged') return principal.kind !== 'system' && ownerKeyOf(actorFor(principal)) === event.payload.ownerKey
  // One member's workspace became ready (docs/plans/member-isolation.md §8.1): theirs alone to hear.
  if (event.type === 'connection.memberWorkspaceReady') return principal.kind === 'org-member' && principal.userId === event.payload.userId
  // An app is its host owner's (docs/plans/apps.md decision 10).
  if (event.type === 'apps.changed' || event.type === 'apps.dataChanged' || event.type === 'apps.activity' || event.type === 'apps.signalOccurred') return principal.kind === 'system' || isHostOwner(principal)
  // The vault is the machine owner's (docs/plans/password-vault.md decision 1).
  if (event.type === 'vault.changed') return principal.kind === 'system' || isHostOwner(principal)
  return null
}

/**
 * The attention entries a principal may see: one per session it can open (plan 004
 * item 5). The owner and the host itself see every entry; a runner sees none.
 */
export async function attentionVisibleTo(principal: Principal, entries: readonly AttentionEntry[], shares: ShareManager): Promise<AttentionEntry[]> {
  if (readsWholeDisk(principal)) return [...entries]
  if (principal.kind === 'runner') return []
  const visible = await Promise.all(entries.map(async (entry) => await shares.roleFor(principal, { kind: 'session', id: entry.sessionId }) !== 'none'))
  return entries.filter((_entry, index) => visible[index])
}

/** Events that carry no resource id and describe the host as a whole; members hear them, guests never do. */
const GUEST_ONLY_HIDDEN = new Set<HostEvent['type']>([
  'device.stateChanged',
  'session.indexChanged',
  'attention.snapshotChanged',
  'issues.invalidated',
  'issues.sourcesChanged',
  'workspaceProjects.changed',
  'codebases.changed',
  'projects.changed',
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
  'integration.changed',
])

/** The session, work, or task an event is about, when it names exactly one. */
export function eventResource(event: HostEvent): ShareResource | null {
  switch (event.type) {
    case 'session.eventReceived':
    case 'session.errorReceived':
    case 'session.forkCreated':
    case 'session.providerChanged':
    case 'session.titleChanged':
    case 'session.pullRequestsChanged':
    case 'session.artifactsChanged':
    case 'session.digestChanged':
    case 'session.stateChanged':
    case 'session.viewChanged':
    case 'session.readStateChanged':
    case 'session.suggestionsChanged':
    case 'session.transcriptChanged':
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
