import type { HostParticipant, PresenceFocus, PresenceParticipant, SessionActivity, SessionParticipant } from '@solus/contracts/presence'
import { sameUser, userKey, type User, type UserId } from '@solus/contracts/user'


export interface PresencePerson {
  user: User
  userId: string
  displayName: string
  isComposing: boolean
  isEditing: boolean
  deviceCount: number
  focus?: PresenceFocus
  activity?: SessionActivity
  clientIds: string[]
}

type AnyParticipant = PresenceParticipant & Partial<Pick<SessionParticipant, 'isComposing'>> & Partial<Pick<HostParticipant, 'focus' | 'activity' | 'isEditing'>>

export interface PeopleOptions {
  self: UserId | null
}

export function personOf(user: User): PresencePerson {
  return {
    user,
    userId: userKey(user.id),
    displayName: user.displayName,
    isComposing: false,
    isEditing: false,
    deviceCount: 1,
    clientIds: [],
  }
}

export function peopleFrom(participants: readonly AnyParticipant[], options: PeopleOptions): PresencePerson[] {
  const byUser = new Map<string, PresencePerson>()
  for (const participant of [...participants].sort((a, b) => a.joinedAt - b.joinedAt)) {
    if (options.self && sameUser(participant.user.id, options.self)) continue
    const key = userKey(participant.user.id)
    const existing = byUser.get(key)
    if (existing) {
      existing.deviceCount += 1
      existing.clientIds.push(participant.clientId)
      if (participant.isComposing) existing.isComposing = true
      if (participant.isEditing) existing.isEditing = true
      continue
    }
    const person = personOf(participant.user)
    person.isComposing = participant.isComposing === true
    person.isEditing = participant.isEditing === true
    person.clientIds.push(participant.clientId)
    if (participant.focus) person.focus = participant.focus
    if (participant.activity) person.activity = participant.activity
    byUser.set(key, person)
  }
  return [...byUser.values()]
}

export function peopleFocusedOn(people: readonly PresencePerson[], focus: PresenceFocus): PresencePerson[] {
  return people.filter((person) => person.focus && sameFocus(person.focus, focus))
}

export function activeTurnAuthorOf(people: readonly PresencePerson[]): string | null {
  for (const person of people) {
    if (person.activity) return person.activity.activeTurn ? userKey(person.activity.activeTurn.author.id) : null
  }
  return null
}

export function activityWords(activity: SessionActivity | undefined): string | null {
  if (activity?.state === 'running') return 'agent running'
  if (activity?.state === 'waiting') return 'waiting for input'
  return null
}

export function sameFocus(a: PresenceFocus, b: PresenceFocus): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'session' && b.kind === 'session') return a.sessionId === b.sessionId
  if (a.kind === 'work' && b.kind === 'work') return a.workId === b.workId
  return true
}

export interface FocusReport {
  serverId: string | null
  focus: PresenceFocus
}

export type FollowStep =
  | { kind: 'wait' }
  | { kind: 'open'; focus: PresenceFocus }
  | { kind: 'hold' }
  | { kind: 'stop'; reason: 'left' | 'navigated' }

export function canFollow(userId: string, hostPeople: readonly PresencePerson[]): boolean {
  return hostPeople.some((person) => person.userId === userId)
}

export function followStep(input: {
  person: PresencePerson | null
  lastOpened: PresenceFocus | null
  mine: FocusReport
  serverId: string
}): FollowStep {
  if (!input.person) return { kind: 'stop', reason: 'left' }
  const target = input.person.focus
  if (!target || target.kind === 'none') return { kind: 'wait' }
  if (!input.lastOpened || !sameFocus(input.lastOpened, target)) return { kind: 'open', focus: target }
  if (input.mine.serverId !== input.serverId || !sameFocus(input.mine.focus, target)) return { kind: 'stop', reason: 'navigated' }
  return { kind: 'hold' }
}

export function composingLabel(people: readonly PresencePerson[]): string | null {
  const names = people.filter((person) => person.isComposing).map((person) => person.displayName)
  if (names.length === 0) return null
  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  return `${names.length} people are typing…`
}

export interface StackedPeople<T extends PresencePerson = PresencePerson> {
  shown: T[]
  overflow: number
}

export function stackPeople<T extends PresencePerson>(people: readonly T[], max: number): StackedPeople<T> {
  if (people.length <= max) return { shown: [...people], overflow: 0 }
  return { shown: people.slice(0, max), overflow: people.length - max }
}
