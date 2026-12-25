import { useEffect, useState } from 'react'
import { useListened } from '../../app/app-context'
import type { SolusApp } from '../../app/solus-app'
import type { ConversationStore } from './conversation-store'

type SessionStoreApp = Pick<SolusApp, 'account' | 'sessionCache' | 'threads' | 'connections' | 'openConversation' | 'conversation' | 'observeConversation'>

function openOrCreate(app: SessionStoreApp, hostId: string, sessionId: string): ConversationStore | null {
  const open = app.openConversation(hostId, sessionId)
  if (open) return open
  const thread = app.threads.thread(hostId, sessionId)
  return thread ? app.conversation(hostId, { record: thread.record }) : null
}

export function useSessionStore(app: SessionStoreApp, hostId: string | null, sessionId: string | null): ConversationStore | null {
  const scope = useListened(app.account.changes, app.sessionCache.scope)
  const listed = useListened(app.threads.changes, () => !!hostId && !!sessionId && !!app.threads.thread(hostId, sessionId))
  const connected = useListened(app.connections.changes, () => !!hostId && !!app.connections.existing(hostId))
  const [held, setHeld] = useState<{ readonly key: string; readonly store: ConversationStore | null }>(() => ({
    key: `${scope}\0${hostId}\0${sessionId}`,
    store: !hostId || !sessionId ? null : connected ? openOrCreate(app, hostId, sessionId) : app.openConversation(hostId, sessionId) ?? null,
  }))
  const key = `${scope}\0${hostId}\0${sessionId}`
  useEffect(() => {
    if (!hostId || !sessionId) {
      setHeld({ key, store: null })
      return
    }
    const store = openOrCreate(app, hostId, sessionId)
    setHeld((current) => current.key === key && current.store === store ? current : { key, store })
    return store ? app.observeConversation(store) : undefined
  }, [app, key, hostId, sessionId, listed, connected])
  const store = held.key === key ? held.store : hostId && sessionId ? app.openConversation(hostId, sessionId) : null
  return store && app.sessionCache.scope() === scope && store.controller.hostId === hostId && store.controller.run.sessionId === sessionId
    ? store
    : null
}
