import { workspaceWorkQuerySchema, workspaceWorkSearchQuerySchema, workspaceCreateWorkSchema, workspaceRequestWorkReviewSchema, workspaceUpdateWorkSchema } from '@solus/contracts/solus-api'
import { searchWorks } from './work-search'
import { linkWorkToSessionTasks } from './work-tasks'
import { sql } from 'drizzle-orm'
import { apiWorkShare } from '@solus/contracts/solus-api/records'
import { workPreview } from '@solus/contracts/work-preview'
import type { Work as WorkRecord, WorkMeta } from '@solus/contracts/types'
import type { WorkspaceCreateWork, WorkspaceRequestWorkReview, WorkspaceWorkReview, WorkspaceUpdateWork, WorkspaceWork, WorkspaceWorkSummary, WorkspaceWorkPage, WorkspaceWorkQuery, WorkspaceWorkSearchPage, WorkspaceWorkSearchQuery } from '@solus/contracts/solus-api'
import { requestAttribution, workspaceAuthorityKey, type WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import { getDatabase } from '../../db/database'
import type { ShareManager } from '../../sharing/share-manager'
import { scopeClause } from '../scope'
import { apiOrganization, apiScope, requireResource, requireScope } from '../workspace/context'
import { offsetPageOf, pageOf, readCursor, readOffset, seekClause } from '../workspace/page'
import { canonicalRequest, createWithReceipt } from '../workspace/receipts'
import { workspaceResourceVisibility } from '../tasks/resource-visibility'
import { getSessionRecord } from '../sessions/session-records'
import { works } from './schema'
import { createWork, loadWork, readWorkMetadataPage } from './works'
import { Work, WorkMovedError, WorkVersionConflictError } from './work'
import { WORK_ACCESS_COLUMNS, workLocation } from './work-rows'
import { visibleSessionId } from '../links/visible-links'
import { workMembership } from './session-access'
import { announceWorkDeleted } from './work-events'
import { requestWorkReview, shareWithReviewers } from './work-reviews'
import { actorFor, ownerKeyOf } from '../../admission/actor'

const WORK_SEARCH_PAGE_MAX = 20

async function domainAnswer<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if (error instanceof WorkVersionConflictError) throw new SolusApiError(412, 'stale_version', error.message)
    if (error instanceof WorkMovedError) throw new SolusApiError(404, 'moved', error.message)
    throw error
  }
}

async function notHere(context: WorkspaceRequestContext, workId: string): Promise<SolusApiError> {
  const location = await workLocation(getDatabase(), apiScope(context), workId, workspaceResourceVisibility(context.principal, 'work', WORK_ACCESS_COLUMNS))
  return location
    ? new SolusApiError(404, 'moved', new WorkMovedError(workId, location).message)
    : new SolusApiError(404, 'not_found', 'Resource not found.')
}

export class WorkApiOperations {
  constructor(private readonly shares: ShareManager) {}

  private async summaries(context: WorkspaceRequestContext, records: (WorkMeta & { id: string })[]): Promise<WorkspaceWorkSummary[]> {
    const access = await this.shares.accessOf(context.principal, 'work', records.map(work => work.id))
    return records.map(work => {
      const owned = access.get(work.id)
      if (!owned) throw new SolusApiError(404, 'not_found', 'Resource not found.')
      return {
        id: work.id, home: context.home, organizationId: work.organizationId === 'local' ? null : work.organizationId,
        ownerKey: owned.ownerKey, role: owned.role, version: work.updatedAt,
        createdAt: work.createdAt, updatedAt: work.updatedAt, title: work.title, type: work.type,
        preview: work.preview, sessionIds: work.sessionIds ?? (work.sessionId ? [work.sessionId] : []),
        pinned: work.pinned ?? false,
        cwd: work.cwd, agentProvider: work.agentProvider,
        share: owned.share && apiWorkShare(owned.share),
      }
    })
  }

  private async records(context: WorkspaceRequestContext, records: WorkRecord[]): Promise<WorkspaceWork[]> {
    const summaries = await this.summaries(context, records)
    return summaries.map((summary, index) => {
      const { content, contentVersion, contentHash, contentAuthor } = records[index]!
      return { ...summary, content, contentVersion, contentHash, contentAuthor }
    })
  }

  private async read(context: WorkspaceRequestContext, workId: string): Promise<Work> {
    const work = await Work.readableBy(actorFor(context.principal), workId, apiScope(context))
    if (!work) throw await notHere(context, workId)
    return work
  }

  async version(context: WorkspaceRequestContext, workId: string): Promise<string> {
    requireScope(context, 'works:read')
    return (await this.read(context, workId)).updatedAt
  }

  async get(context: WorkspaceRequestContext, workId: string): Promise<WorkspaceWork> {
    requireScope(context, 'works:read')
    return (await this.records(context, [await this.read(context, workId)]))[0]
  }

  async list(context: WorkspaceRequestContext, input: WorkspaceWorkQuery): Promise<WorkspaceWorkPage> {
    const query = workspaceWorkQuerySchema.parse(input)
    requireScope(context, 'works:read')
    const filters = [scopeClause(apiScope(context), sql`works.organization_id`),
      workspaceResourceVisibility(context.principal, 'work', WORK_ACCESS_COLUMNS),
      seekClause(sql`works.created_at`, sql`works.id`, readCursor(query.cursor))]
    if (query.cwd) filters.push(sql`cwd = ${query.cwd}`)
    if (query.type) filters.push(sql`type = ${query.type}`)
    if (query.sessionId) {
      filters.push(sql`(works.session_id = ${query.sessionId} OR ${workMembership(sql`works.id`, sql`${query.sessionId}`)})`,
        visibleSessionId(actorFor(context.principal), sql`${query.sessionId}`, sql`works.organization_id`))
    }
    const records = await readWorkMetadataPage(sql.join(filters, sql` AND `), query.limit + 1)
    if (!records.length && query.sessionId) await requireResource(this.shares, context, { kind: 'session', id: query.sessionId }, 'read.transcript')
    return pageOf(await this.summaries(context, records), query.limit, item => ({ time: Date.parse(item.createdAt), id: item.id }))
  }

  async search(context: WorkspaceRequestContext, input: WorkspaceWorkSearchQuery): Promise<WorkspaceWorkSearchPage> {
    const query = workspaceWorkSearchQuerySchema.parse(input)
    requireScope(context, 'works:read')
    const limit = Math.min(query.limit, WORK_SEARCH_PAGE_MAX)
    const offset = readOffset(query.cursor)
    const visible = sql`${scopeClause(apiScope(context), sql`works.organization_id`)} AND ${workspaceResourceVisibility(context.principal, 'work', WORK_ACCESS_COLUMNS)}`
    const found = await searchWorks(visible, query.q, { type: query.type, limit: limit + 1, offset })
    const items = found.slice(0, limit).map(({ id, title, type, updatedAt, snippet }) => ({ id, title: title.slice(0, 500), type, updatedAt, snippet: snippet.slice(0, 2000) }))
    return offsetPageOf(items, offset, limit, found.length > limit)
  }

  async create(context: WorkspaceRequestContext, input: WorkspaceCreateWork, key: string): Promise<WorkspaceWork> {
    input = workspaceCreateWorkSchema.parse(input)
    requireScope(context, 'works:write')
    if (context.principal.kind === 'guest') throw new SolusApiError(403, 'forbidden', 'Guests cannot create root works.')
    const session = await this.parentSession(context, input.originSessionId)
    return createWithReceipt(workspaceAuthorityKey(context), 'work', key, canonicalRequest(input), async () => {
      if (input.id && await loadWork(apiScope(context), input.id)) throw new SolusApiError(409, 'conflict', 'This work already exists.')
      const work = await domainAnswer(() => createWork(apiOrganization(context), input.title, input.type, input.content,
        workPreview(input.type, input.content), input.originSessionId ?? undefined, session?.provider ?? input.agentProvider ?? 'claude-code', input.cwd ?? '~', input.id, requestAttribution(context),
        ownerKeyOf(actorFor(context.principal)) ?? undefined))
      await this.shares.shareWithOrganization({ kind: 'work', id: work.id }, context.principal)
      if (work.type !== 'artifact' && context.actingAgent?.linkWorkToTask !== false) await linkWorkToSessionTasks(apiScope(context), work)
      return (await this.records(context, [work]))[0]
    }, async workId => {
      await requireResource(this.shares, context, { kind: 'work', id: workId }, 'edit')
      return (await this.records(context, [await this.read(context, workId)]))[0]
    })
  }

  private async parentSession(context: WorkspaceRequestContext, originSessionId: string | null | undefined) {
    if (!originSessionId) return null
    await requireResource(this.shares, context, { kind: 'session', id: originSessionId }, 'edit')
    const session = await getSessionRecord(apiScope(context), originSessionId)
    if (!session && !context.actingAgent) throw new SolusApiError(404, 'not_found', 'Parent session not found.')
    return session
  }

  async requestReview(context: WorkspaceRequestContext, workId: string, input: WorkspaceRequestWorkReview, key: string): Promise<WorkspaceWorkReview> {
    input = workspaceRequestWorkReviewSchema.parse(input)
    requireScope(context, 'works:write')
    await requireResource(this.shares, context, { kind: 'work', id: workId }, 'edit')
    const review = await getDatabase().transaction(async () => {
      const requested = await domainAnswer(() => requestWorkReview(apiScope(context), workId, {
        reviewers: input.reviewerIds.map((userId) => ({ userId, displayName: userId })),
        message: input.message,
        expectedContentVersion: input.expectedContentVersion,
        requestId: key,
      }, actorFor(context.principal).user))
      await shareWithReviewers(this.shares, context.principal, workId, input.reviewerIds)
      return requested
    })
    return {
      state: review.state,
      reviewers: review.reviewers.map(({ reviewerId, displayName, decision, isStale, isAwaiting }) => ({ reviewerId, displayName, decision, isStale, isAwaiting })),
    }
  }

  private async locked(context: WorkspaceRequestContext, workId: string, version: string): Promise<WorkRecord> {
    const db = getDatabase()
    await db.all(sql`SELECT id FROM ${works} WHERE id = ${workId} AND ${scopeClause(apiScope(context))} ${db.engine === 'postgres' ? sql`FOR UPDATE` : sql``}`)
    const work = await this.read(context, workId)
    if (work.updatedAt !== version) throw new SolusApiError(412, 'stale_version', 'Read the latest version before saving.')
    return work
  }

  async update(context: WorkspaceRequestContext, workId: string, input: WorkspaceUpdateWork, version: string): Promise<WorkspaceWork> {
    input = workspaceUpdateWorkSchema.parse(input)
    requireScope(context, 'works:write')
    return getDatabase().transaction(async () => {
      await requireResource(this.shares, context, { kind: 'work', id: workId }, 'edit')
      const { contentVersion: expectedContentVersion } = await this.locked(context, workId, version)
      const entity = await Work.byId(apiScope(context), workId)
      const { content, title } = input
      if (content !== undefined) {
        await domainAnswer(() => entity.updateContent({ content, title, expectedUpdatedAt: version, expectedContentVersion, author: requestAttribution(context), reason: context.actingAgent ? 'agent' : 'edit' }))
      } else if (title !== undefined) await domainAnswer(() => entity.updateTitle({ title, expectedUpdatedAt: version }))
      const saved = entity.record()
      await linkWorkToSessionTasks(apiScope(context), saved)
      return (await this.records(context, [saved]))[0]
    })
  }

  async delete(context: WorkspaceRequestContext, workId: string, version: string): Promise<void> {
    requireScope(context, 'works:write')
    await getDatabase().transaction(async () => {
      await requireResource(this.shares, context, { kind: 'work', id: workId }, 'own')
      await this.locked(context, workId, version)
      const work = await Work.byId(apiScope(context), workId)
      await announceWorkDeleted({ workId, version: work.updatedAt, contentVersion: work.contentVersion })
      await work.delete()
      await this.shares.forget({ kind: 'work', id: workId })
    })
  }
}
