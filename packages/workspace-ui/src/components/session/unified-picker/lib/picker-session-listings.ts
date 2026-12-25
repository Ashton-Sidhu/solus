import { isSessionLinkReason } from '@solus/contracts/session-search'
import type { Issue } from '@solus/contracts/task-types'
import type { SessionMeta, SessionSearchHit, SessionSearchResult } from '@solus/contracts/types'
import { snippetWindow } from '@solus/contracts/search-snippet'
import type { SidebarSessionChild } from '../../../../contexts/workspace/session-sidebar.store.svelte'
import { isDone } from '../../../tasks/lib/tasks-list-view'
import { activeSince, keepsArchive, keepsHost, type PickerFilters } from './picker-filters'
import { activityScore, compareRelevance, nameScore, type Relevance } from './picker-relevance'
import type { SearchQuery } from '@solus/contracts/search-query'
import type { PickerSort } from './picker-search'
import type { ConversationHit } from './picker-rows'


export interface TaskSession {
  task: Issue
  session: SidebarSessionChild
}

export type SessionListing =
  | {
      kind: 'session'
      task: Issue
      session: SidebarSessionChild
      hit?: ConversationHit
      additionalMatches?: ConversationHit[]
      hitServerId?: string
      ts: number
      relevance: Relevance
      rank?: number
      reason?: SessionSearchHit['reason']
    }
  | { kind: 'conversation'; meta: SessionMeta; hit?: ConversationHit; additionalMatches?: ConversationHit[]; hitServerId?: string; ts: number; relevance: Relevance; rank?: number; reason?: SessionSearchHit['reason'] }

function conversationHit(result: SessionSearchHit): ConversationHit | undefined {
  if (!result.snippet) return undefined
  return {
    messageId: result.messageId,
    snippet: snippetWindow(result.snippet),
    ts: result.ts,
    rank: result.rank,
    target: result.target,
  }
}

export function compareListings(sort: PickerSort) {
  return (a: SessionListing, b: SessionListing): number => {
    const byLink = Number(isSessionLinkReason(b.reason)) - Number(isSessionLinkReason(a.reason))
    if (byLink) return byLink
    if (sort === 'relevance') {
      if (a.relevance.tier !== b.relevance.tier || a.relevance.tier === 'name') {
        const byRelevance = compareRelevance(a.relevance, b.relevance)
        if (byRelevance) return byRelevance
      }
      const rankA = a.rank ?? Number.POSITIVE_INFINITY
      const rankB = b.rank ?? Number.POSITIVE_INFINITY
      if (rankA !== rankB) return rankA - rankB
    }
    return b.ts - a.ts
  }
}

export function sessionIdentity(session: { serverId?: string | null; sessionId?: string | null; tabId?: string | null }): string {
  return session.sessionId ? `session:${session.sessionId}` : JSON.stringify([session.serverId ?? '', `tab:${session.tabId}`])
}

export interface MatchedSessions {
  named: SessionListing[]
  inMessages: SessionListing[]
}

export function matchedSessions(
  nameHits: readonly TaskSession[],
  unclaimed: readonly SessionListing[],
  conversations: readonly SessionSearchResult[],
  ownerBySessionId: ReadonlyMap<string, TaskSession>,
  sort: PickerSort,
  search: SearchQuery,
  now: number,
): MatchedSessions {
  const byKey = new Map<string, SessionListing>()
  for (const { task, session } of nameHits) {
    const key = sessionIdentity(session)
    const ts = session.lastActivityAt || task.updatedAt
    const score = nameScore(session.label, search) + activityScore(ts, now, isDone(task))
    if (!byKey.has(key)) byKey.set(key, { kind: 'session', task, session, ts: session.lastActivityAt, relevance: { tier: 'name', score } })
  }
  for (const listing of unclaimed) {
    if (listing.kind !== 'conversation') continue
    const title = listing.meta.customTitle ?? ''
    if (!search.matchName(title)) continue
    const key = sessionIdentity(listing.meta)
    if (!byKey.has(key)) byKey.set(key, { ...listing, relevance: { tier: 'name', score: nameScore(title, search) + activityScore(listing.ts, now) } })
  }
  const found = new Map<string, SessionListing>()
  for (const result of conversations) {
    const key = sessionIdentity(result.session)
    const owner = ownerBySessionId.get(key)
    let listing = byKey.get(key) ?? found.get(key)
    if (!listing) {
      listing = foundListing(result, owner, search, now)
      if (listing.relevance.tier === 'name') byKey.set(key, listing)
      else found.set(key, listing)
    }
    mergeSessionPassages(listing, result, owner?.session.serverId ?? '')
    if (isSessionLinkReason(result.reason)) {
      listing.relevance = { tier: 'id', score: -result.rank }
      byKey.set(key, listing)
      found.delete(key)
    }
  }
  const named = [...byKey.values()].sort(compareListings(sort))
  return { named, inMessages: sort === 'recency' ? [...found.values()].sort(compareListings(sort)) : [...found.values()] }
}

function foundListing(result: SessionSearchResult, owner: TaskSession | undefined, search: SearchQuery, now: number): SessionListing {
  if (owner) {
    const ts = owner.session.lastActivityAt
    return { kind: 'session', task: owner.task, session: owner.session, ts, relevance: { tier: 'evidence', score: activityScore(ts || owner.task.updatedAt, now, isDone(owner.task)) } }
  }
  const ts = Date.parse(result.session.lastTimestamp) || result.ts
  const title = result.session.customTitle ?? ''
  const name = search.matchName(title)
  const relevance: Relevance = name
    ? { tier: 'name', score: name.score + activityScore(ts, now) }
    : { tier: 'evidence', score: activityScore(ts, now) }
  return { kind: 'conversation', meta: result.session, hit: conversationHit(result), ts, relevance }
}

function mergeSessionPassages(listing: SessionListing, result: SessionSearchResult, preferredHost: string): void {
  const hitServerId = result.session.serverId ?? ''
  const changesSource = listing.hitServerId !== undefined && listing.hitServerId !== hitServerId
  if (changesSource) {
    if (listing.hitServerId === preferredHost) return
    if (hitServerId !== preferredHost && listing.hitServerId! < hitServerId) return
  }
  listing.rank = Math.min(listing.rank ?? Number.POSITIVE_INFINITY, result.rank)
  listing.reason = result.reason
  const hits = new Map<number, ConversationHit>()
  for (const hit of [...(changesSource ? [] : [listing.hit, ...(listing.additionalMatches ?? [])]), conversationHit(result), ...(result.additionalMatches ?? []).map(conversationHit)]) {
    if (hit) hits.set(hit.messageId, hit)
  }
  const ordered = [...hits.values()].sort((a, b) => a.rank - b.rank || b.ts - a.ts || a.messageId - b.messageId)
  listing.hitServerId = hitServerId
  if (listing.kind === 'conversation') listing.meta = result.session
  listing.hit = ordered[0]
  listing.additionalMatches = ordered.slice(1, 3)
}

export function unclaimedSessions(
  recent: readonly SessionMeta[],
  ownerBySessionId: ReadonlyMap<string, TaskSession>,
  filters: PickerFilters,
  now: number,
): SessionListing[] {
  const since = activeSince(filters, now)
  return recent.flatMap((meta): SessionListing[] => {
    const ts = Date.parse(meta.lastTimestamp) || 0
    if (ownerBySessionId.has(sessionIdentity(meta))) return []
    if (since !== undefined && ts < since) return []
    if (filters.agent !== 'any' && meta.provider !== filters.agent) return []
    if (!keepsHost(meta.serverId, filters) || !keepsArchive(meta.archived, filters)) return []
    return [{ kind: 'conversation', meta, ts, relevance: { tier: 'evidence', score: 0 } }]
  })
}
