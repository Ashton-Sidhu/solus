import type { Session, SessionTitleChangedEvent } from '@solus/contracts/types'
import { homeHost, runHost } from './run-location'

export interface ChangedSessionTitle {
  sessionId: string
  taskServerId: string
}

export function applySessionTitleChange(
  sessions: Record<string, Session>,
  serverId: string,
  event: SessionTitleChangedEvent,
): ChangedSessionTitle[] {
  const changed: ChangedSessionTitle[] = []
  for (const [sessionId, session] of Object.entries(sessions)) {
    if (session.forked) continue
    if (runHost(session.run) !== serverId || session.id !== event.sessionId) continue
    session.title = event.title ?? 'New Tab'
    session.titleCustom = event.title !== null
    changed.push({ sessionId, taskServerId: homeHost(session.run) })
  }
  return changed
}
