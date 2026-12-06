import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import { parseUserKey, userKey, type Attribution, type User } from '@solus/contracts/user'
import type { AgentId } from '@solus/contracts/types'
import { INTERNAL_PRINCIPAL, type Principal } from './principal'
import { machineKind } from '../host/machine-kind'
import { cloudAccountOf, hostUser, hostUserKey, isHostUserKey } from '../host/host-user'

export interface Actor {
  principal: Principal
  user: User | null
}

export const HOST_ACTOR: Actor = { principal: INTERNAL_PRINCIPAL, user: null }

export function actorFor(principal: Principal): Actor {
  return { principal, user: userFor(principal) }
}

function userFor(principal: Principal): User | null {
  switch (principal.kind) {
    case 'owner': {
      if (principal.via === 'local') return hostUser()
      const host = hostUser()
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

export function ownerKeyOf(actor: Actor): string | null {
  if (actor.user) return userKey(actor.user.id)
  const kind = actor.principal.kind
  return kind === 'owner' ? hostUserKey() : null
}

export interface AgentVia {
  sessionId: string
  provider?: AgentId
  title?: string
}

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

export function unattendedActorFor(user: User, organizationId: string, label: string): Actor | null {
  if (isHostUserKey(userKey(user.id))) return { principal: { kind: 'owner', via: 'local', deviceId: null, deviceLabel: label, expiresAt: null }, user }
  if (user.id.kind !== 'account' || machineKind() !== 'cloud') return null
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

export function memberSeat(accountId: string, name?: string): Seat {
  const seat: Extract<Seat, { kind: 'user' }> = { kind: 'user', userId: { kind: 'account', accountId } }
  if (name) seat.name = name
  return seat
}

export function insightsAccountOf(actor: Actor | undefined): User | null {
  if (!actor) return null
  const user = actor.user ?? (actor.principal.kind === 'system' ? hostUser() : null)
  if (!user) return null
  const accountId = cloudAccountOf(userKey(user.id))
  return accountId ? { ...user, id: { kind: 'account', accountId } } : null
}
