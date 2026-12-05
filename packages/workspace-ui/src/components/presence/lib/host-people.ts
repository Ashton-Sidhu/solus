import type { PresenceFocus, SessionActivity } from '@solus/contracts/presence'
import type { Session } from '@solus/contracts/types'
import { sessionTitle } from '../../../lib/sessionUtils'
import { activityWords, type PresencePerson } from './presence-people'
import { runHost } from '../../../contexts/workspace/run-location'

export interface HostPerson extends PresencePerson {
  serverId: string
}

export function hostPeopleAcrossHosts(serverIds: readonly string[], peopleOn: (serverId: string) => PresencePerson[]): HostPerson[] {
  const rows: HostPerson[] = []
  for (const serverId of serverIds) {
    for (const person of peopleOn(serverId)) rows.push({ ...person, serverId })
  }
  return rows
}

export interface RosterPerson extends PresencePerson {
  presences: HostPerson[]
}

export function rosterPeople(rows: readonly HostPerson[]): RosterPerson[] {
  const byIdentity = new Map<string, RosterPerson>()
  for (const row of rows) {
    const key = row.userId
    const existing = byIdentity.get(key)
    if (existing) {
      existing.presences.push(row)
      existing.deviceCount += row.deviceCount
      existing.clientIds.push(...row.clientIds)
      if (row.isComposing) existing.isComposing = true
      if (row.isEditing) existing.isEditing = true
      if ((!existing.focus || existing.focus.kind === 'none') && row.focus && row.focus.kind !== 'none') {
        existing.focus = row.focus
        if (row.activity) existing.activity = row.activity
        else delete existing.activity
      }
      if (!existing.user.avatarUrl && row.user.avatarUrl) existing.user = { ...existing.user, avatarUrl: row.user.avatarUrl }
      continue
    }
    const person: RosterPerson = {
      user: row.user,
      userId: key,
      displayName: row.displayName,
      isComposing: row.isComposing,
      isEditing: row.isEditing,
      deviceCount: row.deviceCount,
      clientIds: [...row.clientIds],
      presences: [row],
    }
    if (row.focus) person.focus = row.focus
    if (row.activity) person.activity = row.activity
    byIdentity.set(key, person)
  }
  return [...byIdentity.values()]
}

export function primaryPresence(person: RosterPerson): HostPerson {
  return person.presences.find((presence) => canJumpTo(presence)) ?? person.presences[0]!
}

export function focusLabel(
  focus: PresenceFocus | undefined,
  names: { sessionLabel: (sessionId: string) => string | null; workLabel?: (workId: string) => string | null },
  activity?: SessionActivity,
  isEditing = false,
): string {
  if (!focus || focus.kind === 'none') return 'Not in a session'
  if (focus.kind === 'work') {
    const title = names.workLabel?.(focus.workId) ?? 'a work'
    return isEditing ? `Editing ${title}` : `In ${title}`
  }
  const title = (activity?.sessionId === focus.sessionId ? activity.title : null) ?? names.sessionLabel(focus.sessionId) ?? 'a session'
  const doing = activityWords(activity?.sessionId === focus.sessionId ? activity : undefined)
  return doing ? `In ${title}, ${doing}` : `In ${title}`
}

export interface RosterNames {
  mountedSessions: Iterable<Session>
  sidebarSessions: Iterable<{ sessionId?: string | null; serverId?: string | null; label: string }>
  workTitle?: (workId: string) => string | null
}

export function sessionLabelIn(names: RosterNames, serverId: string, sessionId: string): string | null {
  for (const current of names.mountedSessions) {
    if (current.id === sessionId && runHost(current.run) === serverId) return sessionTitle(current)
  }
  for (const row of names.sidebarSessions) {
    if (row.sessionId === sessionId && row.serverId === serverId) return row.label
  }
  return null
}

export function whereIs(person: HostPerson, names: RosterNames): string {
  return focusLabel(person.focus, {
    sessionLabel: (sessionId) => sessionLabelIn(names, person.serverId, sessionId),
    workLabel: (workId) => names.workTitle?.(workId) ?? null,
  }, person.activity, person.isEditing)
}

export function rosterWhere(person: RosterPerson, names: RosterNames, spansHosts: boolean, hostLabel: (serverId: string) => string | undefined): string {
  const presence = primaryPresence(person)
  const where = whereIs(presence, names)
  const host = spansHosts ? hostLabel(presence.serverId) : undefined
  return host ? `${where} · ${host}` : where
}

export function canJumpTo(person: HostPerson): boolean {
  return !!person.focus && person.focus.kind !== 'none'
}
