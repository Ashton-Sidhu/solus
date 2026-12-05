import type { Session, SessionReference } from '@solus/contracts/types'
import type { ListedSession } from '../../../contexts/workspace/session-list.store.svelte'
import { checkoutPlace } from '../../../contexts/workspace/run-location'
import { sessionTitle } from '../../../lib/sessionUtils'

export interface SessionReferenceSources {
  sessionFor(tabId: string): Session | null | undefined
  serverIdFor(tabId: string): string
  listed(sessionId: string): ListedSession | null | undefined
}

export function referenceForTab(sources: SessionReferenceSources, tabId: string): SessionReference | null {
  const session = sources.sessionFor(tabId)
  if (!session?.agentSessionId || !session.run.provider) return null
  return {
    sessionId: session.id,
    provider: session.run.provider,
    title: sessionTitle(session),
    cwd: checkoutPlace(session.run)?.path ?? '',
    serverId: sources.serverIdFor(tabId),
  }
}

export function referenceForListed(sources: SessionReferenceSources, sessionId: string): SessionReference | null {
  const listed = sources.listed(sessionId)
  if (!listed) return null
  return {
    sessionId: listed.sessionId,
    provider: listed.opensWith.provider,
    title: listed.title ?? 'Session',
    cwd: listed.opensWith.cwd ?? '',
    serverId: listed.serverId,
  }
}

export function referenceForRow(
  sources: SessionReferenceSources,
  row: { tabId?: string | null; sessionId?: string | null },
): SessionReference | null {
  if (row.tabId) return referenceForTab(sources, row.tabId)
  return row.sessionId ? referenceForListed(sources, row.sessionId) : null
}

export interface ReferencedRow {
  tabIds: readonly string[]
  sessionId?: string
}

export function referencesForRows(
  sources: SessionReferenceSources,
  rows: readonly ReferencedRow[],
): SessionReference[] {
  return rows.flatMap((row) => referenceForRow(sources, { tabId: row.tabIds[0], sessionId: row.sessionId }) ?? [])
}
