import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type {
  AgentId,
  Work as WorkRecord,
  WorkMeta,
  WorkPrevious,
  WorkRevision,
  WorkRevisionSummary,
  WorkType,
} from '@solus/contracts/types'
import { subjectKey } from '@solus/contracts/notifications'
import type { Attribution } from '@solus/contracts/user'
import { workPreview } from '@solus/contracts/work-preview'
import { afterDatabaseCommit, getDatabase, type Db } from '../../db/database'
import { documentContentHash } from '../../docs/content-hash'
import type { Actor } from '../../admission/actor'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import { workspaceResourceVisibility } from '../tasks/resource-visibility'
import { workRevisions, works, workLiveDocs } from './schema'
import { resourceLinks } from '../links/schema'
import { creatorOf, deleteEdgesOf, edgeClause, provenanceOf, sessionOwner } from '../links/resource-links'
import { claimSessionOwner, sessionIdentityOf } from '../sessions/session-identity'
import { hostUserKey } from '../../host/host-user'
import { deleteThreadsOf } from '../comments/comment-threads'
import { emitWorkChanged } from './work-events'
import { emitSessionArtifactsChanged } from '../sessions/session-artifacts'
import { workLiveBridge } from './work-live-bridge'
import { storageForWork } from './work-storage'
import { deleteActivityFor } from '../activity/activity'
import { recordNewMentions } from '../activity/mentions'
import { resolve } from '../notifications/store'
import { hostAttribution } from '../stored-attribution'
import {
  REVISION_SUMMARY_COLUMNS,
  WORK_ACCESS_COLUMNS,
  authorJson,
  insertRevision,
  isoTime,
  metaFromRow,
  revisionRow,
  revisionSummaryRowSchema,
  revisionSummaryFromRow,
  workFromRow,
  workLocation,
  workRow,
  type WorkLocation,
  type WorkRow,
} from './work-rows'

export class WorkMovedError extends Error {
  readonly code = 'MOVED' as const

  constructor(readonly workId: string, readonly location: WorkLocation) {
    super(`Work ${workId} moved to organization ${location.organizationId}.`)
    this.name = 'WorkMovedError'
  }
}

export type WorkContentChangeReason = 'edit' | 'agent'


export class WorkVersionConflictError extends Error {
  constructor(readonly precondition: 'content' | 'record') {
    super(precondition === 'content'
      ? 'This work changed after it was read. Read it again before saving.'
      : 'This work changed in the cloud. Reload the saved copy before saving.')
    this.name = 'WorkVersionConflictError'
  }
}

interface WorkPreconditions {
  expectedContentVersion: number
  expectedUpdatedAt?: string
}

interface WorkBodyWrite {
  content: string
  title?: string
  author: Attribution | null
}

type UpdateWorkContent = WorkBodyWrite & WorkPreconditions & { reason: WorkContentChangeReason }

function nextUpdatedAt(row: WorkRow): number {
  return Math.max(Date.now(), row.updated_at + 1)
}

async function writeMeta(db: Db, id: string, meta: WorkMeta): Promise<void> {
  await db.run(sql`
    UPDATE ${works} SET
      title = ${meta.title},
      preview = ${meta.preview},
      type = ${meta.type},
      session_id = ${meta.sessionId ?? null},
      agent_provider = ${meta.agentProvider},
      cwd = ${meta.cwd},
      pinned = ${meta.pinned === undefined ? null : meta.pinned ? 1 : 0},
      updated_at = ${Date.parse(meta.updatedAt)}
    WHERE id = ${id}
  `)
}

async function checkpointOfCurrent(db: Db, row: WorkRow): Promise<number> {
  const existing = z.object({ rev: z.number() }).nullish().parse(await db.get(sql`
    SELECT rev FROM ${workRevisions}
    WHERE work_id = ${row.id} AND source_content_version = ${row.content_version}
    ORDER BY rev DESC LIMIT 1
  `))
  if (existing) return existing.rev
  const current = workFromRow(row)
  return insertRevision(db, row.organization_id, row.id, {
    content: current.content,
    capturedAt: Date.now(),
    sourceContentVersion: current.contentVersion,
    author: current.contentAuthor,
    reason: 'checkpoint',
    contentHash: current.contentHash,
  })
}

async function changeBody(db: Db, row: WorkRow, write: WorkBodyWrite, checkpoint: 'agent' | null): Promise<void> {
  if (write.content === (row.content ?? '')) {
    const meta = metaFromRow(row)
    if (write.title !== undefined && write.title !== meta.title) {
      await writeMeta(db, row.id, { ...meta, title: write.title, updatedAt: isoTime(nextUpdatedAt(row)) })
    }
    return
  }
  const displaced = checkpoint === null ? null : await checkpointOfCurrent(db, row)
  const written = await writeBody(db, row, write)
  if (checkpoint === null || displaced === null) return
  await insertRevision(db, row.organization_id, row.id, {
    content: write.content,
    capturedAt: Date.now(),
    sourceContentVersion: written.contentVersion,
    author: write.author,
    reason: checkpoint,
    contentHash: written.contentHash,
  })
  await db.run(sql`UPDATE ${works} SET previous_revision_id = ${displaced} WHERE id = ${row.id}`)
}

async function writeBody(db: Db, row: WorkRow, body: { content: string; author: Attribution | null; title?: string }): Promise<{ contentVersion: number; contentHash: string }> {
  await recordNewMentions(db, row.organization_id, { kind: 'work', id: row.id, title: body.title || row.title || 'Untitled' }, body.author ?? hostAttribution(), row.content ?? '', body.content)
  const contentVersion = row.content_version + 1
  const contentHash = documentContentHash(body.content)
  await db.run(sql`
    UPDATE ${works} SET
      title = ${body.title ?? row.title},
      preview = ${workPreview(row.type ?? 'doc', body.content)},
      content_version = ${contentVersion},
      content_hash = ${contentHash},
      content_author = ${authorJson(body.author)},
      updated_at = ${nextUpdatedAt(row)}
    WHERE id = ${row.id}
  `)
  await (await storageForWork(db, row.organization_id, row.id)).capture(db, { organizationId: row.organization_id, workId: row.id, contentHash, revisionId: null }, body.content)
  return { contentVersion, contentHash }
}

function checkPreconditions(row: WorkRow, expected: { expectedContentVersion?: number; expectedUpdatedAt?: string }): void {
  if (expected.expectedUpdatedAt !== undefined && expected.expectedUpdatedAt !== isoTime(row.updated_at)) {
    throw new WorkVersionConflictError('record')
  }
  if (expected.expectedContentVersion !== undefined && expected.expectedContentVersion !== row.content_version) {
    throw new WorkVersionConflictError('content')
  }
}

export class Work implements WorkRecord {
  id!: string
  organizationId!: string
  title!: string
  preview!: string
  type!: WorkType
  createdAt!: string
  updatedAt!: string
  sessionId?: string
  sessionIds?: string[]
  agentProvider!: AgentId
  cwd!: string
  pinned?: boolean
  content!: string
  contentVersion!: number
  contentHash!: string
  contentAuthor!: Attribution | null
  readonly #organizationId: string
  #previousRevisionId: number | null = null

  private constructor(row: WorkRow) {
    this.#organizationId = row.organization_id
    this.hydrate(row)
  }

  private hydrate(row: WorkRow): void {
    const record = workFromRow(row)
    for (const key of Object.keys(this)) {
      if (!(key in record)) Reflect.deleteProperty(this, key)
    }
    Object.assign(this, record)
    this.#previousRevisionId = row.previous_revision_id
  }

  static async byId(scope: RecordScope, workId: string): Promise<Work> {
    const work = await Work.find(scope, workId)
    if (work) return work
    const location = await workLocation(getDatabase(), scope, workId)
    if (location) throw new WorkMovedError(workId, location)
    throw new Error(`Work not found: ${workId}`)
  }

  static async find(scope: RecordScope, workId: string): Promise<Work | null> {
    await workLiveBridge()?.flush(workId)
    const row = await workRow(getDatabase(), scope, workId)
    return row ? new Work(row) : null
  }

  static async readableBy(actor: Actor, workId: string, scope: RecordScope = recordScopeOf(actor.principal)): Promise<Work | null> {
    await workLiveBridge()?.flush(workId)
    const row = await workRow(getDatabase(), scope, workId, false, workspaceResourceVisibility(actor.principal, 'work', WORK_ACCESS_COLUMNS))
    return row ? new Work(row) : null
  }

  static async openFor(actor: Actor, workId: string): Promise<Work | null> {
    const work = await Work.readableBy(actor, workId)
    if (work) return work
    const location = await workLocation(getDatabase(), recordScopeOf(actor.principal), workId, workspaceResourceVisibility(actor.principal, 'work', WORK_ACCESS_COLUMNS))
    if (location) throw new WorkMovedError(workId, location)
    return null
  }

  record(): WorkRecord {
    return structuredClone(this)
  }

  get previousRevisionId(): number | null {
    return this.#previousRevisionId
  }

  async flushStorage(): Promise<void> {
    const db = getDatabase()
    if (!await workRow(db, this.#organizationId, this.id)) throw new Error(`Work not found: ${this.id}`)
    await (await storageForWork(db, this.#organizationId, this.id)).flush(this.id)
  }

  private async mutate(change: (db: Db, row: WorkRow) => Promise<void>): Promise<this> {
    return getDatabase().transaction(async (db) => {
      const row = await workRow(db, this.#organizationId, this.id, true)
      if (!row) throw new Error(`Work not found: ${this.id}`)
      await change(db, row)
      const committed = await workRow(db, this.#organizationId, this.id)
      if (!committed) throw new Error(`Work not found: ${this.id}`)
      this.hydrate(committed)
      if (committed.updated_at !== row.updated_at || committed.content_version !== row.content_version || committed.pinned !== row.pinned) {
        await (await storageForWork(db, this.#organizationId, this.id)).changed(db, this.#organizationId, this.id, false)
        emitWorkChanged({ workId: this.id, version: this.updatedAt, contentVersion: this.contentVersion })
      }
      return this
    })
  }

  async updateContent(input: UpdateWorkContent): Promise<this> {
    return this.throughLiveDoc(input.author, () => this.mutate(async (db, row) => {
      checkPreconditions(row, input)
      await changeBody(db, row, input, input.reason === 'agent' ? 'agent' : null)
    }))
  }

  async applyLiveProjection(input: { content: string; author: Attribution | null }): Promise<this> {
    return this.mutate(async (db, row) => {
      await changeBody(db, row, { content: input.content, author: input.author }, null)
      await db.run(sql`UPDATE ${workLiveDocs} SET body_version = (SELECT content_version FROM ${works} WHERE id = ${row.id}),
        needs_projection = 0 WHERE work_id = ${row.id} AND organization_id = ${row.organization_id}`)
    })
  }

  private async throughLiveDoc(by: Attribution | null, write: () => Promise<this>): Promise<this> {
    const bridge = workLiveBridge()
    if (!bridge) return write()
    await bridge.write(this.id, by, async () => (await write()).content)
    return this
  }

  async updateTitle(input: { title: string; expectedUpdatedAt?: string }): Promise<this> {
    return this.mutate(async (db, row) => {
      const meta = metaFromRow(row)
      checkPreconditions(row, input)
      if (input.title === meta.title) return
      await writeMeta(db, row.id, { ...meta, title: input.title, updatedAt: isoTime(nextUpdatedAt(row)) })
    })
  }

  async restoreRevision(input: { revisionId: number; author: Attribution | null } & WorkPreconditions): Promise<this> {
    const target = await this.revision(input.revisionId)
    return this.throughLiveDoc(input.author, () => this.mutate(async (db, row) => {
      checkPreconditions(row, input)
      const stored = z.object({ content_hash: z.string() }).nullish().parse(await db.get(sql`SELECT content_hash FROM ${workRevisions}
        WHERE work_id = ${row.id} AND rev = ${input.revisionId} AND organization_id = ${row.organization_id}`))
      if (!stored || stored.content_hash !== target.contentHash) throw new Error('The revision changed before it could be restored.')
      const content = target.content
      if (content === (row.content ?? '')) return
      const displaced = await checkpointOfCurrent(db, row)
      const written = await writeBody(db, row, { content, author: input.author })
      await insertRevision(db, row.organization_id, row.id, {
        content,
        capturedAt: Date.now(),
        sourceContentVersion: written.contentVersion,
        author: input.author,
        reason: 'restore',
        contentHash: written.contentHash,
      })
      await db.run(sql`UPDATE ${works} SET previous_revision_id = ${displaced} WHERE id = ${row.id}`)
    }))
  }

  async checkpoint(input: { reason: 'checkpoint' | 'review'; expectedContentVersion: number }): Promise<WorkRevision> {
    let revisionId = 0
    await this.mutate(async (db, row) => {
      checkPreconditions(row, input)
      const existing = z.object({ rev: z.number() }).nullish().parse(await db.get(sql`
        SELECT rev FROM ${workRevisions}
        WHERE work_id = ${row.id} AND source_content_version = ${row.content_version} AND reason = ${input.reason}
        ORDER BY rev DESC LIMIT 1
      `))
      if (existing) {
        revisionId = existing.rev
        return
      }
      const current = workFromRow(row)
      revisionId = await insertRevision(db, row.organization_id, row.id, {
        content: current.content,
        capturedAt: Date.now(),
        sourceContentVersion: current.contentVersion,
        author: current.contentAuthor,
        reason: input.reason,
        contentHash: current.contentHash,
      })
    })
    return this.revision(revisionId)
  }

  async revisions(): Promise<WorkRevisionSummary[]> {
    const rows = revisionSummaryRowSchema.array().parse(await getDatabase().all(sql`
      SELECT ${REVISION_SUMMARY_COLUMNS} FROM ${workRevisions} WHERE work_id = ${this.id} ORDER BY rev
    `))
    return rows.map(revisionSummaryFromRow)
  }

  async revision(revisionId: number): Promise<WorkRevision> {
    const row = await revisionRow(getDatabase(), this.#organizationId, this.id, revisionId)
    if (!row) throw new Error(`Revision ${revisionId} of work ${this.id} not found.`)
    return { ...revisionSummaryFromRow(row), content: row.content ?? '' }
  }

  async previous(): Promise<WorkPrevious | null> {
    if (this.#previousRevisionId === null) return null
    const row = await revisionRow(getDatabase(), this.#organizationId, this.id, this.#previousRevisionId)
    return row ? { content: row.content ?? '', updatedAt: isoTime(row.updated_at) } : null
  }

  async setPinned(pinned: boolean): Promise<this> {
    return this.mutate(async (db, row) => {
      const meta = metaFromRow(row)
      if (pinned) meta.pinned = true
      else delete meta.pinned
      await writeMeta(db, row.id, meta)
    })
  }

  async linkSession(sessionId: string, by: Attribution | null = null): Promise<this> {
    await this.mutate(async (db, row) => {
      await claimSessionOwner(sessionId, { ownerKey: hostUserKey(), organizationId: row.organization_id }, {}, db)
      const sessionHome = await sessionIdentityOf(sessionId, db)
      if (sessionHome && sessionHome.organizationId !== row.organization_id) throw new Error('A work and the session it belongs to are in one organization.')
      const createdBy = await creatorOf(by ?? { kind: 'system' }, () => sessionOwner(db, sessionId))
      const added = (await db.run(sql`
        INSERT INTO ${resourceLinks}(organization_id, source_kind, source_id, target_kind, target_scope, target_key, relation, source, status, author, created_by, created_at)
        VALUES (${row.organization_id}, 'session', ${sessionId}, 'work', '', ${row.id}, 'member', ${by ? provenanceOf(by) : 'system'}, 'active',
          ${authorJson(by)}, ${createdBy}, ${Date.now()})
        ON CONFLICT(organization_id, source_kind, source_id, target_kind, target_scope, target_key) DO NOTHING
      `)).changes > 0
      if (added) await db.run(sql`UPDATE ${works} SET updated_at = ${nextUpdatedAt(row)} WHERE id = ${row.id}`)
    })
    await afterDatabaseCommit(async () => emitSessionArtifactsChanged(sessionId))
    return this
  }

  async unlinkSession(sessionId: string): Promise<this> {
    await this.mutate(async (db, row) => {
      const removed = (await db.run(sql`
        DELETE FROM ${resourceLinks} WHERE ${edgeClause({ sourceKind: 'session', sourceId: sessionId, targetKind: 'work', targetScope: '', targetKey: row.id })}
      `)).changes > 0
      if (removed) await db.run(sql`UPDATE ${works} SET updated_at = ${nextUpdatedAt(row)} WHERE id = ${row.id}`)
    })
    await afterDatabaseCommit(async () => emitSessionArtifactsChanged(sessionId))
    return this
  }

  async moveTo(location: WorkLocation): Promise<void> {
    await getDatabase().transaction(async (db) => {
      const row = await workRow(db, this.#organizationId, this.id, true)
      if (!row) throw new Error(`Work not found: ${this.id}`)
      await resolve(db, row.organization_id, subjectKey({ kind: 'work', workId: this.id }))
      await db.run(sql`UPDATE ${works} SET location = ${JSON.stringify(location)} WHERE id = ${this.id}`)
    })
  }

  async delete(): Promise<void> {
    await getDatabase().transaction(async (db) => {
      const row = await workRow(db, this.#organizationId, this.id, true)
      if (!row) throw new Error(`Work not found: ${this.id}`)
      await (await storageForWork(db, this.#organizationId, this.id)).remove(db, this.#organizationId, this.id)
      await deleteThreadsOf(db, { organizationId: row.organization_id, kind: 'work', id: this.id })
      await deleteEdgesOf(db, 'work', this.id)
      await deleteActivityFor({ kind: 'work', id: this.id }, db)
      await db.run(sql`DELETE FROM ${works} WHERE id = ${this.id}`)
      await resolve(db, row.organization_id, subjectKey({ kind: 'work', workId: this.id }))
    })
  }
}
