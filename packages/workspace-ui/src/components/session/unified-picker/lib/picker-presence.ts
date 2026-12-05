import type { PresenceFocus } from '@solus/contracts/presence'
import type { PresencePerson } from '../../../presence/lib/presence-people'
import type { PickerEntry } from './picker-rows'

export interface PickerSessionRef {
  serverId: string
  sessionId: string
}

export function pickerRowSessions(row: Exclude<PickerEntry, { kind: 'record' }>): PickerSessionRef[] {
  if (row.kind === 'conversation') {
    const serverId = row.hitServerId ?? row.meta.serverId
    return serverId ? [{ serverId, sessionId: row.meta.sessionId }] : []
  }
  const children = row.kind === 'task' ? row.sessions : [row.session]
  const refs: PickerSessionRef[] = []
  for (const child of children) {
    if (child.serverId && child.sessionId) refs.push({ serverId: child.serverId, sessionId: child.sessionId })
  }
  return refs
}

export function peopleOnSessions(
  sessions: PickerSessionRef[],
  peopleFocusedOn: (serverId: string, focus: PresenceFocus) => PresencePerson[],
): PresencePerson[] {
  const byUser = new Map<string, PresencePerson>()
  for (const { serverId, sessionId } of sessions) {
    for (const person of peopleFocusedOn(serverId, { kind: 'session', sessionId })) {
      if (!byUser.has(person.userId)) byUser.set(person.userId, { ...person, isComposing: false })
    }
  }
  return [...byUser.values()]
}
