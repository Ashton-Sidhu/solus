import { serverConnections } from '@solus/client-core/server-connections'
import { toasts } from '../../lib/toasts'
import { memberByKey } from '../../components/users/lib/organization-people'
import { sessionListStore } from '../workspace/session-list.store.svelte'
import { unopenableSessionNotice } from '../workspace/shared-sessions'
import { sharesStore } from './shares.store.svelte'

export function noticeUnopenableSession(serverId: string, sessionId: string): boolean {
  const facts = sessionListStore.shareFacts(sessionId)
  if (!facts) return false
  const { message, description } = unopenableSessionNotice({
    isHostConnected: serverConnections.serverIds().includes(serverId),
    ownerName: memberByKey(sharesStore.directory, facts.share.ownerKey)?.displayName ?? null,
    title: facts.title,
  })
  toasts.info(message, description ? { description } : undefined)
  return true
}
