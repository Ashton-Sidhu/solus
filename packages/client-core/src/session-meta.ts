import type { SessionMeta } from '@solus/contracts/types'
import { isSolusApiId } from '@solus/contracts/uplink'
import type { HostApi } from './host-api'
import { serverConnections } from './server-connections'

interface SessionMetaHosts {
  resolveId(serverId: string): string
  apiFor(serverId: string): Pick<HostApi, 'getSessionInfos'>
}

export interface SessionRecordMeta {
  meta: SessionMeta | null
  runnerHostId: string | null
}

export type SessionMetaReadListener = (serverId: string, meta: SessionMeta) => void

const metaReadListeners = new Set<SessionMetaReadListener>()

export function onSessionMetaRead(listener: SessionMetaReadListener): () => void {
  metaReadListeners.add(listener)
  return () => metaReadListeners.delete(listener)
}

interface PendingSessionMeta {
  resolve(read: SessionRecordMeta): void
}

class SessionMetaReader {
  private readonly pendingByServer = new Map<string, Map<string, PendingSessionMeta[]>>()
  private readonly scheduledServers = new Set<string>()

  constructor(private readonly hosts: SessionMetaHosts) {}

  read(serverId: string, sessionId: string): Promise<SessionRecordMeta> {
    const resolvedServerId = this.hosts.resolveId(serverId)
    return new Promise((resolve) => {
      let pending = this.pendingByServer.get(resolvedServerId)
      if (!pending) {
        pending = new Map()
        this.pendingByServer.set(resolvedServerId, pending)
      }
      const listeners = pending.get(sessionId) ?? []
      listeners.push({ resolve })
      pending.set(sessionId, listeners)
      if (this.scheduledServers.has(resolvedServerId)) return
      this.scheduledServers.add(resolvedServerId)
      queueMicrotask(() => void this.flush(resolvedServerId))
    })
  }

  private async flush(serverId: string): Promise<void> {
    this.scheduledServers.delete(serverId)
    const pending = this.pendingByServer.get(serverId)
    if (!pending) return
    this.pendingByServer.delete(serverId)
    const sessionIds = [...pending.keys()]
    let results: Array<SessionMeta | null>
    try {
      results = await this.hosts.apiFor(serverId).getSessionInfos(sessionIds)
    } catch {
      results = sessionIds.map(() => null)
    }
    for (let index = 0; index < sessionIds.length; index++) {
      const sessionId = sessionIds[index]
      const answered = results[index] ?? null
      const runnerHostId = isSolusApiId(serverId) ? answered?.serverId ?? null : null
      const meta = stampSessionMeta(answered, serverId)
      if (meta) for (const listener of metaReadListeners) listener(serverId, meta)
      for (const listener of pending.get(sessionId) ?? []) listener.resolve({ meta, runnerHostId })
    }
  }
}

const readers = new WeakMap<SessionMetaHosts, SessionMetaReader>()

function readerFor(hosts: SessionMetaHosts): SessionMetaReader {
  let reader = readers.get(hosts)
  if (!reader) {
    reader = new SessionMetaReader(hosts)
    readers.set(hosts, reader)
  }
  return reader
}

export function stampSessionMeta(
  meta: SessionMeta | null,
  serverId: string,
): SessionMeta | null {
  if (meta) meta.serverId = serverId
  return meta
}

export function stampSessionMetas(
  sessions: SessionMeta[],
  serverId: string,
): SessionMeta[] {
  for (const meta of sessions) meta.serverId = serverId
  return sessions
}

export async function readSessionMeta(
  serverId: string,
  sessionId: string,
  hosts: SessionMetaHosts = serverConnections,
): Promise<SessionMeta | null> {
  return (await readerFor(hosts).read(serverId, sessionId)).meta
}

export function readSessionRecordMeta(
  serverId: string,
  sessionId: string,
  hosts: SessionMetaHosts = serverConnections,
): Promise<SessionRecordMeta> {
  return readerFor(hosts).read(serverId, sessionId)
}
