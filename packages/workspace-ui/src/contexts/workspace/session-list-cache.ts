import { z } from 'zod'
import type { PinnedSession, SessionRecord } from '@solus/contracts/types'
import type { CloudSessionRow } from './cloud-sessions.svelte'

const SESSION_LIST_CACHE_KEY = 'solus:session-list-cache:v1'
const PINNED_SESSIONS_CACHE_KEY = 'solus:pinned-sessions-cache:v1'
const MAX_CACHED_RECORDS_PER_HOST = 200
const MAX_CACHED_HOSTS = 12
const MAX_CACHE_BYTES = 1_500_000

export interface CachedHostSessions {
  serverId: string
  revision?: string
  records: SessionRecord[]
  cloudRows?: CloudSessionRow[]
}

const cachedRecordSchema = z.looseObject({
  sessionId: z.string(),
  provider: z.string(),
  lastActivityAt: z.number(),
  createdAt: z.number(),
  status: z.string(),
})

const cachedCloudRowSchema = z.object({
  sessionId: z.string(),
  apiServerId: z.string(),
  title: z.string().nullable(),
  provider: z.string(),
  model: z.string().nullable(),
  repositoryKey: z.string().nullable(),
  branch: z.string().nullable(),
  lastActivityAt: z.number(),
})

const cachedHostSchema = z.object({
  serverId: z.string(),
  revision: z.string().optional(),
  records: z.custom<SessionRecord[]>(
    (value) => Array.isArray(value) && (value.length === 0 || (cachedRecordSchema.safeParse(value[0]).success && cachedRecordSchema.safeParse(value[value.length - 1]).success)),
  ),
  cloudRows: z.custom<CloudSessionRow[]>(
    (value) => Array.isArray(value) && (value.length === 0 || cachedCloudRowSchema.safeParse(value[0]).success),
  ).optional(),
})

const sessionListCacheSchema = z.object({
  version: z.literal(1),
  hosts: z.array(cachedHostSchema),
})

const pinnedSessionSchema = z.looseObject({
  sessionId: z.string(),
  provider: z.string(),
  title: z.string(),
  pinnedAt: z.number(),
})

const pinnedCacheSchema = z.object({
  version: z.literal(1),
  pins: z.custom<PinnedSession[]>(
    (value) => Array.isArray(value) && (value.length === 0 || pinnedSessionSchema.safeParse(value[0]).success),
  ),
})

export function loadCachedSessionList(): CachedHostSessions[] {
  try {
    const raw = globalThis.localStorage?.getItem(SESSION_LIST_CACHE_KEY)
    if (!raw) return []
    const parsed = sessionListCacheSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data.hosts : []
  } catch {
    return []
  }
}

export function saveCachedSessionList(hosts: readonly CachedHostSessions[]): void {
  try {
    const storage = globalThis.localStorage
    if (!storage) return
    const bounded = hosts.slice(0, MAX_CACHED_HOSTS).map((host) => {
      const records = host.records.length > MAX_CACHED_RECORDS_PER_HOST
        ? host.records.slice(0, MAX_CACHED_RECORDS_PER_HOST)
        : host.records
      const revision = records.length === host.records.length ? host.revision : undefined
      const entry: CachedHostSessions = {
        serverId: host.serverId,
        records,
      }
      if (revision) entry.revision = revision
      if (host.cloudRows?.length) entry.cloudRows = host.cloudRows.slice(0, MAX_CACHED_RECORDS_PER_HOST)
      return entry
    })
    const payload = JSON.stringify({ version: 1, hosts: bounded })
    if (payload.length <= MAX_CACHE_BYTES) storage.setItem(SESSION_LIST_CACHE_KEY, payload)
  } catch {
  }
}

export function clearCachedSessionList(): void {
  try {
    globalThis.localStorage?.removeItem(SESSION_LIST_CACHE_KEY)
  } catch {
  }
}

export function loadCachedPinnedSessions(): PinnedSession[] {
  try {
    const raw = globalThis.localStorage?.getItem(PINNED_SESSIONS_CACHE_KEY)
    if (!raw) return []
    const parsed = pinnedCacheSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data.pins : []
  } catch {
    return []
  }
}

export function saveCachedPinnedSessions(pins: readonly PinnedSession[]): void {
  try {
    const storage = globalThis.localStorage
    if (!storage) return
    storage.setItem(PINNED_SESSIONS_CACHE_KEY, JSON.stringify({ version: 1, pins }))
  } catch {
  }
}

export function clearCachedPinnedSessions(): void {
  try {
    globalThis.localStorage?.removeItem(PINNED_SESSIONS_CACHE_KEY)
  } catch {
  }
}
