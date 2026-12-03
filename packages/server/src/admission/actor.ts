import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import { parseUserKey, userKey, type Attribution, type User } from '@solus/contracts/user'
import type { AgentId } from '@solus/contracts/types'
import { INTERNAL_PRINCIPAL, type Principal } from './principal'
import { machineKind } from '../host/machine-kind'
import { cloudAccountOf, hostUser, hostUserKey, isHostUserKey } from '../host/host-user'

/**
 * Who a request or a turn is for (plans/012-user-actor-and-activity.md §4): the
 * user, with the principal that admitted them. `SolusServer.handle()` resolves it
 * once per RPC, so handlers and runtime methods never convert a principal.
 */
export interface Actor {
  principal: Principal
  /** Null only for the host's own work: the host itself, and a runner. */
  user: User | null
}

/** The host acting for itself: automations, agent tools, internal calls. */
export const HOST_ACTOR: Actor = { principal: INTERNAL_PRINCIPAL, user: null }

/**
 * The actor behind a principal. The host's owner, local or over the tunnel, is
 * the host's user: its `local` id, or its account once the host is linked
 * (`host-user.ts` follows the link). A member is their account; a guest is their
 * guest id. A runner and the host itself are nobody.
 */
export function actorFor(principal: Principal): Actor {
  return { principal, user: userFor(principal) }
}

function userFor(principal: Principal): User | null {
  switch (principal.kind) {
    case 'owner': {
      if (principal.via === 'local') return hostUser()
      const host = hostUser()
      // A linked host always has its user; the fallback is for a host with no settings.
      const user: User = host ? { ...host } : { id: { kind: 'account', accountId: principal.userId }, displayName: principal.displayName ?? principal.userId }
      if (principal.displayName) user.displayName = principal.displayName
      return user
    }
    case 'org-member': {
      const user: User = { id: { kind: 'account', accountId: principal.userId }, displayName: principal.displayName }
      if (principal.email) user.email = principal.email
      if (principal.avatarUrl) user.avatarUrl = principal.avatarUrl
      return user
    }
    case 'guest':
      return { id: { kind: 'guest', guestId: principal.guestId }, displayName: principal.displayName }
    case 'runner':
    case 'system':
      return null
  }
}

/**
 * The user key a record this actor makes is owned under, and a grant they give
 * names (§4): their user's. The host's owner on a host with no user yet (the
 * Solus API, tests) is the host's key. Null for the host itself and a runner,
 * which own nothing.
 */
export function ownerKeyOf(actor: Actor): string | null {
  if (actor.user) return userKey(actor.user.id)
  const kind = actor.principal.kind
  return kind === 'owner' ? hostUserKey() : null
}

/** The agent session that did something, as an attribution names it. `title` is the session's name then. */
export interface AgentVia {
  sessionId: string
  provider?: AgentId
  title?: string
}

/**
 * Who did something for this actor (§2): the user, or the host itself. Work done
 * through an agent's turn or an automation names it, and the person it was for.
 */
export function attributionOf(actor: Actor, via?: AgentVia | { automationId: string; name?: string }): Attribution {
  if (via && 'sessionId' in via) {
    const agent: Attribution = { kind: 'agent', sessionId: via.sessionId }
    if (via.provider) agent.provider = via.provider
    if (via.title) agent.title = via.title
    if (actor.user) agent.for = actor.user
    return agent
  }
  if (via) {
    const automation: Attribution = { kind: 'automation', automationId: via.automationId }
    if (via.name) automation.name = via.name
    if (actor.user) automation.for = actor.user
    return automation
  }
  return actor.user ? { kind: 'user', user: actor.user } : { kind: 'system' }
}

/**
 * Whose seat an actor's turn runs on (§3). The owner, linked or not, runs on the
 * host login; a member on their own seat. A guest runs no turn (`seatForTurn`
 * refuses one); the seat of whoever shared the link is only where a guest's reads,
 * such as usage and commands, come from.
 */
export function seatFor(actor: Actor): Seat {
  const principal = actor.principal
  switch (principal.kind) {
    case 'org-member':
      return memberSeat(principal.userId, principal.displayName)
    case 'guest': {
      const sharer = principal.share.sharedByUserId
      return isHostUserKey(sharer) ? HOST_LOGIN_SEAT : { kind: 'user', userId: parseUserKey(sharer) }
    }
    case 'owner':
    case 'runner':
    case 'system':
      return HOST_LOGIN_SEAT
  }
}

/**
 * The actor for unattended work done for a person named only by a stored user —
 * an automation's creator (plans/019-acting-identity.md decision 4). The host's
 * user acts as the owner; a member as a member of the work's organization, with
 * only what a member may reach. Null for anyone else: a guest's work does not run
 * unattended.
 */
export function unattendedActorFor(user: User, organizationId: string, label: string): Actor | null {
  if (isHostUserKey(userKey(user.id))) return { principal: { kind: 'owner', via: 'local', deviceId: null, deviceLabel: label, expiresAt: null }, user }
  if (user.id.kind !== 'account') return null
  return {
    principal: {
      kind: 'org-member',
      userId: user.id.accountId,
      organizationId,
      organizationRole: 'member',
      teamIds: [],
      hostKind: machineKind(),
      displayName: user.displayName,
      deviceId: label,
      expiresAt: Number.MAX_SAFE_INTEGER,
      deviceLabel: label,
    },
    user,
  }
}

/** A member's own seat; their name, when known, names its folder. */
export function memberSeat(accountId: string, name?: string): Seat {
  const seat: Extract<Seat, { kind: 'user' }> = { kind: 'user', userId: { kind: 'account', accountId } }
  if (name) seat.name = name
  return seat
}

/**
 * The account a turn is attributed to in Insights (organization-scope §6.1): the
 * actor's own account, and for the host's own admitted work the account that
 * linked the host. Null where no account is known, and for a turn with no actor.
 */
export function insightsAccountOf(actor: Actor | undefined): User | null {
  if (!actor) return null
  const user = actor.user ?? (actor.principal.kind === 'system' ? hostUser() : null)
  if (!user) return null
  // The host's user is named by the account the host is linked to (plans/031 D4).
  const accountId = cloudAccountOf(userKey(user.id))
  return accountId ? { ...user, id: { kind: 'account', accountId } } : null
}
