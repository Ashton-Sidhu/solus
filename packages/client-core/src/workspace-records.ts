import { apiTime, linkIdOf, sessionPullRequest, sessionRecord, sessionView, workRecord, workSummary } from '@solus/contracts/solus-api/records'
import type { Work, WorkListingMeta, SessionRecord, SessionRecordListFilter, SessionSearchHit } from '@solus/contracts/types'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { WorkspaceLinkEnds, WorkspaceSessionSearchMatch, WorkspaceWork } from '@solus/contracts/solus-api'
import { WORKSPACE_SESSION_IDS_MAX } from '@solus/contracts/solus-api/queries'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import { ApiRequestError, pages, type EntityTag, type SolusApi } from './sdk/solus-api'

type RecordMethods = Pick<SolusAPI, 'createWork' | 'saveWork' | 'loadWork' | 'listWorks' | 'deleteWork' | 'sessionRecordList' | 'sessionRecordGet' | 'sessionRecordSearch' | 'sessionCloudList' | 'sessionMove' | 'sessionTurnDiff' | 'sessionCompleteTree' | 'sessionUpdate' | 'sessionPullRequests' | 'sessionPullRequestPut' | 'sessionPullRequestDelete'>

async function notFoundAsNull<T>(read: Promise<T>): Promise<T | null> {
  try { return await read }
  catch (error) { if (error instanceof ApiRequestError && error.status === 404 && error.code !== 'moved') return null; throw error }
}

function sessionListFilters(filter: SessionRecordListFilter | undefined) {
  return {
    provider: filter?.provider, cwd: filter?.projectPath, repositoryKey: filter?.repositoryKey, includeWorktrees: filter?.includeWorktrees,
    place: filter?.chats ? 'chat' as const : undefined, scope: filter?.scope, parentSessionId: filter?.parentSessionId,
    sessionIds: filter?.sessionIds, settledAfter: filter?.settledAfter === undefined ? undefined : new Date(filter.settledAfter).toISOString(),
  }
}

const searchHit = ({ snippet, timestamp, messagePosition, rank, target }: WorkspaceSessionSearchMatch): SessionSearchHit => ({
  snippet, ts: Date.parse(timestamp), messageId: messagePosition, rank, target: target && { ...target, timestamp: Date.parse(target.timestamp) },
})

const pullRequestLink = (sessionId: string, url: string): WorkspaceLinkEnds => ({ from: { kind: 'session', id: sessionId }, to: { kind: 'pr', url } })

export function workspaceRecordMethods(api: SolusApi): RecordMethods {
  const readPages = new Map<string, { revision: string; records: SessionRecord[]; nextCursor: string | null; indexing: boolean }>()
  const workVersions = new Map<string, string>()
  const rememberWork = (work: WorkspaceWork): Work => { workVersions.set(work.id, work.version); return workRecord(work) }
  const workVersion = async (workId: string) => workVersions.get(workId) ?? (await api.getWork({ path: { workId } })).version
  return {
    async createWork(title, type, content, _preview, sessionId, agentProvider, cwd, id) {
      return rememberWork(await api.createWork({ body: { title, type, content: content ?? '', originSessionId: sessionId, agentProvider, cwd, id } }))
    },
    async saveWork(workId, { title, content }, base) {
      return rememberWork(await api.updateWork({ path: { workId }, body: { title, content }, version: base.updatedAt }))
    },
    loadWork: workId => notFoundAsNull(api.getWork({ path: { workId } }).then(rememberWork)),
    async listWorks() {
      const works: WorkListingMeta[] = []
      for await (const page of pages(cursor => api.listWorks({ query: { limit: 200, cursor } }))) {
        for (const work of page.items) { if (!workVersions.has(work.id)) workVersions.set(work.id, work.version); works.push(workSummary(work)) }
      }
      return works.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    },
    async deleteWork(workId) {
      await api.deleteWork({ path: { workId }, version: await workVersion(workId) })
      workVersions.delete(workId)
    },
    async sessionRecordList(filter, onFirstPage) {
      const records = new Map<string, SessionRecord>()
      let cursor = filter?.cursor
      let indexing = false
      let completeRevision: string | undefined
      const filters = sessionListFilters(filter)
      for (;;) {
        const opening = onFirstPage && !cursor && filter?.limit === undefined && !filter?.knownRevision
        const query = { ...filters, limit: opening ? 32 : 200, cursor, order: 'activity' as const, include: ['earlierProviders' as const, 'dismissedPullRequests' as const] }
        const key = JSON.stringify(query)
        const saved = readPages.get(key)
        const disk = !cursor && filter?.limit === undefined && filter?.knownRevision
        const entityTag: EntityTag = {}
        const answer = await api.listSessions({ query, knownVersion: disk || saved?.revision, entityTag }).catch((error) => {
          if (error instanceof ApiRequestError && error.status === 304) return null
          throw error
        })
        if (!answer && disk) return { records: [], indexing: false, unchanged: true, revision: disk }
        const page = answer ? { records: answer.items.map(sessionRecord), nextCursor: answer.nextCursor, indexing: answer.indexing } : saved
        if (!page) throw new Error('The host confirmed a session list that is no longer cached.')
        const revision = answer ? entityTag.value : saved?.revision
        if (answer && revision) {
          readPages.delete(key)
          readPages.set(key, { ...page, revision })
          if (readPages.size > 4) readPages.delete(readPages.keys().next().value!)
        }
        if (!cursor && !page.nextCursor && filter?.limit === undefined) completeRevision = revision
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
        return sessionRecord(await api.getSession({ path: { sessionId }, query: { include: ['earlierProviders', 'dismissedPullRequests'] } }))
      }
      catch (error) {
        if (error instanceof ApiRequestError && (error.status === 403 || (error.status === 404 && error.code !== 'moved'))) return null
        throw error
      }
    },
    async sessionCloudList(sessionIds) {
      const records: SessionRecord[] = []
      if (sessionIds) {
        for (let at = 0; at < sessionIds.length; at += WORKSPACE_SESSION_IDS_MAX) {
          const page = await api.listSessions({ query: { home: 'person', scope: 'all', sessionIds: sessionIds.slice(at, at + WORKSPACE_SESSION_IDS_MAX), limit: WORKSPACE_SESSION_IDS_MAX } })
          records.push(...page.items.map(sessionRecord))
        }
        return records
      }
      for await (const page of pages(cursor => api.listSessions({ query: { home: 'person', order: 'activity', limit: 200, cursor } }))) records.push(...page.items.map(sessionRecord))
      return records
    },
    sessionMove: async (sessionId, organizationId) => sessionRecord(await api.updateSession({ path: { sessionId }, body: { organizationId } })),
    sessionTurnDiff: (sessionId, turnIndex) => api.getSessionTurnDiff({ path: { sessionId, turnIndex } }),
    async sessionCompleteTree(sessionId, completedRemoteIds) {
      const { remote, completed } = await api.completeSessionTree({ path: { sessionId }, body: { completedRemoteIds } })
      return { remote, completed: completed.map(item => ({ sessionId: item.sessionId, view: sessionView(item.view) })) }
    },
    async sessionUpdate(sessionId, { snoozedUntil, ...change }) {
      const body = { ...change, ...(snoozedUntil !== undefined && { snoozedUntil: snoozedUntil === null ? null : apiTime(snoozedUntil) }) }
      const { state, view } = sessionRecord(await api.updateSession({ path: { sessionId }, body }))
      return { state: state ?? undefined, view: view ?? undefined }
    },
    async sessionPullRequests(sessionId) {
      const { pullRequests, dismissedPullRequests } = await api.getSession({ path: { sessionId }, query: { include: ['dismissedPullRequests'] } })
      return { items: pullRequests.map(sessionPullRequest), dismissed: dismissedPullRequests }
    },
    async sessionPullRequestPut(sessionId, url) {
      if (!pullRequestIdentityOf(url)) throw new Error('That URL does not name a pull request.')
      await api.createLink({ body: pullRequestLink(sessionId, url) })
    },
    async sessionPullRequestDelete(sessionId, pullRequest) {
      await api.deleteLink({ path: { linkId: linkIdOf(pullRequestLink(sessionId, `https://${pullRequest.repository}/pull/${pullRequest.number}`)) } })
    },
    async sessionRecordSearch({ query, chats, activeSince, ...filters }) {
      const answer = await api.searchSessions({ query: {
        ...filters, q: query, place: chats ? 'chat' : undefined, include: ['dismissedPullRequests'],
        activeSince: activeSince === undefined ? undefined : apiTime(activeSince),
      } })
      return {
        results: answer.items.map(({ session, rank, timestamp, reason, matches: [best, ...others] }) => ({
          ...(best ? searchHit(best) : { snippet: '', ts: Date.parse(timestamp), messageId: -1 }),
          rank, reason, record: sessionRecord(session), additionalMatches: others.map(searchHit),
        })),
        total: answer.total,
        nextCursor: answer.nextCursor,
        indexing: answer.indexing,
      }
    },
  }
}
