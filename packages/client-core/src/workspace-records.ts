import { randomId } from './random-id'
import { workRecord, workSummary, sessionRecord } from '@solus/contracts/solus-api/records'
import type { Work, WorkListingMeta, SessionRecord, SessionRecordListFilter } from '@solus/contracts/types'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { WorkspaceSessionSearchResult, WorkspaceWork } from '@solus/contracts/solus-api'
import { SolusApiClient, WorkspaceRequestError } from '@solus/contracts/solus-api/client'
import { WORKSPACE_SESSION_IDS_MAX } from '@solus/contracts/solus-api/queries'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'

type RecordMethods = Pick<SolusAPI, 'createWork' | 'saveWork' | 'loadWork' | 'listWorks' | 'deleteWork' | 'sessionRecordList' | 'sessionRecordGet' | 'sessionRecordSearch' | 'sessionCloudList' | 'sessionMove' | 'sessionTurnDiff' | 'sessionUpdate' | 'sessionPullRequests' | 'sessionPullRequestPut' | 'sessionPullRequestDelete'>
type SessionSearchHitPart = Pick<WorkspaceSessionSearchResult['items'][number], 'snippet' | 'timestamp' | 'messageId' | 'rank' | 'reason' | 'target'>

async function notFoundAsNull<T>(read: Promise<T>): Promise<T | null> {
  try { return await read }
  catch (error) { if (error instanceof WorkspaceRequestError && error.status === 404 && error.code !== 'MOVED') return null; throw error }
}


function sessionListFilters(filter: SessionRecordListFilter | undefined) {
  const flag = (value: boolean | undefined) => value === undefined ? undefined : value ? 'true' as const : 'false' as const
  return {
    provider: filter?.provider, projectPath: filter?.projectPath, repositoryKey: filter?.repositoryKey, includeWorktrees: flag(filter?.includeWorktrees), chats: flag(filter?.chats),
    scope: filter?.scope, parentSessionId: filter?.parentSessionId,
  }
}

export function workspaceRecordMethods(client: SolusApiClient): RecordMethods {
  const pages = new Map<string, { revision: string; records: SessionRecord[]; nextCursor: string | null; indexing: boolean }>()
  const workVersions = new Map<string, string>()
  const rememberWork = (work: WorkspaceWork): Work => { workVersions.set(work.id, work.version); return workRecord(work) }
  const workVersion = async (id: string) => workVersions.get(id) ?? (await client.request('getWork', { id })).version
  return {
    async createWork(title, type, content, _preview, sessionId, agentProvider, cwd, id) {
      return rememberWork(await client.request('createWork', { body: { title, type, content: content ?? '', originSessionId: sessionId, agentProvider, projectKey: cwd, id }, key: randomId() }))
    },
    async saveWork(id, updates, base) {
      const expectedContentVersion = updates.content === undefined ? undefined : base.contentVersion
      return rememberWork(await client.request('updateWork', { id, body: { title: updates.title, content: updates.content, expectedContentVersion }, version: base.updatedAt }))
    },
    loadWork: id => notFoundAsNull(client.request('getWork', { id }).then(rememberWork)),
    async listWorks() {
      const works: WorkListingMeta[] = []
      let cursor: string | undefined
      do {
        const page = await client.request('listWorks', { query: { limit: 200, cursor } })
        for (const work of page.items) { if (!workVersions.has(work.id)) workVersions.set(work.id, work.version); works.push(workSummary(work)) }
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return works.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    },
    async deleteWork(id) {
      await client.request('deleteWork', { id, version: await workVersion(id) })
      workVersions.delete(id)
    },
    async sessionRecordList(filter, onFirstPage) {
      const records = new Map<string, SessionRecord>()
      let cursor = filter?.cursor
      let indexing = false
      let completeRevision: string | undefined
      const filters = sessionListFilters(filter)
      for (;;) {
        const opening = onFirstPage && !cursor && filter?.limit === undefined && !filter?.knownRevision
        const query = { ...filters, limit: opening ? 32 : 200, cursor, order: 'activity' as const, includeProviderHistory: 'true' as const, includePullRequestDismissals: 'true' as const }
        const key = JSON.stringify(query)
        const saved = pages.get(key)
        const disk = !cursor && filter?.limit === undefined && filter?.knownRevision
        const known = disk || saved?.revision
        let revision: string | undefined
        const input = { query, onEntityTag: (tag: string) => { revision = tag } }
        const response = known ? await client.request('listSessions', { ...input, ifNoneMatch: known }) : await client.request('listSessions', input)
        if (!response && disk) return { records: [], indexing: false, unchanged: true, revision: disk }
        const page = response ? { records: response.items.map(sessionRecord), nextCursor: response.nextCursor, indexing: response.indexing } : saved
        if (!page) throw new Error('The host confirmed a session list that is no longer cached.')
        if (response && revision) {
          pages.delete(key)
          pages.set(key, { ...page, revision })
          if (pages.size > 4) pages.delete(pages.keys().next().value!)
        }
        if (!cursor && !page.nextCursor && filter?.limit === undefined) completeRevision = response ? revision : saved?.revision
        if (opening && page.nextCursor) onFirstPage({ records: page.records, indexing: page.indexing })
        for (const record of page.records) records.set(record.sessionId, record)
        indexing ||= page.indexing
        cursor = page.nextCursor ?? undefined
        if (!cursor || (filter?.limit !== undefined && records.size >= filter.limit)) break
      }
      const sorted = [...records.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt || a.sessionId.localeCompare(b.sessionId))
      return { records: filter?.limit === undefined ? sorted : sorted.slice(0, filter.limit), indexing, ...(completeRevision && { revision: completeRevision }) }
    },
    async sessionRecordGet(sessionId) {
      try {
        return sessionRecord(await client.request('getSession', { id: sessionId, query: { includeProviderHistory: 'true', includePullRequestDismissals: 'true' } }))
      }
      catch (error) {
        if (error instanceof WorkspaceRequestError && (error.status === 403 || (error.status === 404 && error.code !== 'MOVED'))) return null
        throw error
      }
    },
    async sessionCloudList(sessionIds) {
      const records: SessionRecord[] = []
      if (sessionIds) {
        for (let at = 0; at < sessionIds.length; at += WORKSPACE_SESSION_IDS_MAX) {
          const ids = sessionIds.slice(at, at + WORKSPACE_SESSION_IDS_MAX).join(',')
          const page = await client.request('listSessions', { query: { home: 'person', scope: 'all', sessionIds: ids, limit: WORKSPACE_SESSION_IDS_MAX } })
          records.push(...page.items.map(sessionRecord))
        }
        return records
      }
      let cursor: string | undefined
      do {
        const page = await client.request('listSessions', { query: { home: 'person', order: 'activity', limit: 200, cursor } })
        records.push(...page.items.map(sessionRecord))
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return records
    },
    sessionMove: async (sessionId) => sessionRecord(await client.request('moveSession', { id: sessionId, body: {} })),
    sessionTurnDiff: (sessionId, turnIndex) => client.request('sessionTurnDiff', { id: sessionId, params: { turnIndex: String(turnIndex) } }),
    sessionUpdate: (sessionId, change) => client.request('updateSession', { id: sessionId, body: change }),
    async sessionPullRequests(sessionId) {
      return client.request('listSessionPullRequests', { id: sessionId, query: { includePullRequestDismissals: 'true' } })
    },
    async sessionPullRequestPut(sessionId, url) {
      if (!pullRequestIdentityOf(url)) throw new Error('That URL does not name a pull request.')
      await client.request('putLink', { body: { from: { kind: 'session', id: sessionId }, to: { kind: 'pr', url } } })
    },
    async sessionPullRequestDelete(sessionId, pullRequest) {
      const url = `https://${pullRequest.repository}/pull/${pullRequest.number}`
      await client.request('deleteLink', { body: { from: { kind: 'session', id: sessionId }, to: { kind: 'pr', url } } })
    },
    async sessionRecordSearch(query) {
      const result = await client.request('searchSessions', { query: {
        includePullRequestDismissals: 'true',
        q: query.query, projectRoot: query.projectRoot, repositoryKey: query.repositoryKey, provider: query.provider, limit: query.limit, offset: query.offset,
        namesOnly: query.namesOnly === undefined ? undefined : query.namesOnly ? 'true' : 'false',
        chats: query.chats ? 'true' : undefined,
        activeSince: query.activeSince,
      } })
      const hit = ({ snippet = '', timestamp, messageId = -1, rank, reason, target }: SessionSearchHitPart) => ({ snippet, ts: timestamp, messageId, rank, reason, target })
      return {
        results: result.items.map(item => ({ ...hit(item), record: sessionRecord(item.session), additionalMatches: item.additionalMatches.map(hit) })),
        total: result.total,
        indexing: result.indexing,
      }
    },
  }
}
