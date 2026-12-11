import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { artifactLinkedAt, isImagePath, type SessionArtifact, type SessionArtifacts } from '@solus/contracts/session-artifacts'
import { getDatabase } from '../../db/database'
import type { Actor } from '../../admission/actor'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import { visibleSessionId } from '../links/visible-links'
import { scopeClause } from '../scope'
import { apps } from '../apps/schema'
import { resourceLinks } from '../links/schema'
import { works } from '../works/schema'
import { workTypeSchema } from '../works/work-rows'
import { readArtifactStills, requestArtifactStills } from '../works/artifact-stills'
import { readSessionPullRequestStates } from './session-pull-requests'
import { readSessionIssues } from '../tasks/task-sessions'
import { ancestorsOf } from './session-records'
import { readVisibleSessionTree } from './visible-session-tree'


type ChangeListener = (sessionId: string) => void
const listeners = new Set<ChangeListener>()

export function onSessionArtifactsChanged(listener: ChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export async function emitSessionArtifactsChanged(sessionId: string): Promise<void> {
  for (const announced of await ancestorsOf(sessionId)) {
    for (const listener of listeners) listener(announced)
  }
}

const workRowSchema = z.object({
  session_id: z.string(),
  linked_at: z.number(),
  id: z.string(),
  title: z.string().nullable(),
  type: workTypeSchema.nullable(),
  pinned: z.number().nullable(),
  updated_at: z.number(),
  preview: z.string().nullable(),
  content_hash: z.string(),
})

const appSlugRowSchema = z.object({ id: z.string(), slug: z.string() })

const linkRowSchema = z.object({
  session_id: z.string(),
  target_kind: z.enum(['file', 'automation', 'app']),
  host_id: z.string(),
  target_key: z.string(),
  title: z.string(),
  linked_at: z.number(),
})

function readableBy(actor: Actor | undefined): SQL {
  return actor ? sql`AND ${visibleSessionId(actor, sql`resource_links.source_id`, sql`resource_links.organization_id`)}` : sql``
}

function inList(ids: readonly string[]): SQL {
  return sql.join(ids.map((id) => sql`${id}`), sql`, `)
}

async function readWorkArtifacts(scope: RecordScope, sessionIds: readonly string[], into: Map<string, SessionArtifact[]>, actor?: Actor): Promise<void> {
  const rows = workRowSchema.array().parse(await getDatabase().all(sql`
    SELECT resource_links.source_id AS session_id, resource_links.created_at AS linked_at, works.id, works.title, works.type,
      works.pinned, works.updated_at, works.preview, works.content_hash
    FROM ${resourceLinks}
    JOIN ${works} ON works.id = resource_links.target_key AND works.organization_id = resource_links.organization_id
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND resource_links.source_kind = 'session' AND resource_links.target_kind = 'work'
      AND resource_links.relation = 'member' AND resource_links.status = 'active' AND works.location IS NULL
      AND resource_links.source_id IN (${inList(sessionIds)}) ${readableBy(actor)}
  `))
  for (const row of rows) {
    const stills = row.type === 'artifact' ? await readArtifactStills(row.id, row.content_hash) : null
    if (row.type === 'artifact' && !stills) {
      requestArtifactStills(scope, row.id, row.content_hash, () => void emitSessionArtifactsChanged(row.session_id))
    }
    into.get(row.session_id)?.push({
      kind: 'work', workId: row.id, title: row.title ?? '', workType: row.type ?? 'doc', linkedAt: row.linked_at,
      pinned: row.pinned === 1, updatedAt: row.updated_at, preview: row.preview ?? '',
      ...(stills && { stills }),
    })
  }
}

async function readLinkArtifacts(scope: RecordScope, sessionIds: readonly string[], into: Map<string, SessionArtifact[]>, actor?: Actor): Promise<void> {
  const rows = linkRowSchema.array().parse(await getDatabase().all(sql`
    SELECT resource_links.source_id AS session_id, resource_links.target_kind, resource_links.target_scope AS host_id, resource_links.target_key,
      resource_links.title, resource_links.created_at AS linked_at
    FROM ${resourceLinks}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)} AND resource_links.source_kind = 'session'
      AND resource_links.target_kind IN ('file', 'automation', 'app') AND resource_links.source_id IN (${inList(sessionIds)}) ${readableBy(actor)}
  `))
  const appIds = [...new Set(rows.filter((row) => row.target_kind === 'app').map((row) => row.target_key))]
  const slugs = new Map(appIds.length === 0 ? [] : appSlugRowSchema.array().parse(await getDatabase().all(sql`SELECT id, slug FROM ${apps} WHERE id IN (${inList(appIds)})`)).map((row) => [row.id, row.slug]))
  for (const row of rows) {
    const items = into.get(row.session_id)
    if (!items) continue
    if (row.target_kind === 'file') {
      items.push({ kind: isImagePath(row.target_key) ? 'image' : 'file', hostId: row.host_id, path: row.target_key, title: row.title, linkedAt: row.linked_at })
    } else if (row.target_kind === 'app') {
      const slug = slugs.get(row.target_key)
      if (slug) items.push({ kind: 'app', hostId: row.host_id, appId: row.target_key, slug, title: row.title, linkedAt: row.linked_at })
    } else {
      items.push({ kind: 'automation', hostId: row.host_id, automationId: row.target_key, title: row.title, linkedAt: row.linked_at })
    }
  }
}

export async function readArtifactsBySession(scope: RecordScope, sessionIds: readonly string[], actor?: Actor): Promise<Map<string, SessionArtifact[]>> {
  const bySession = new Map<string, SessionArtifact[]>(sessionIds.map((id) => [id, []]))
  for (const [sessionId, links] of await readSessionPullRequestStates(scope, sessionIds, false, actor)) {
    bySession.get(sessionId)?.push(...links.items.map((link): SessionArtifact => ({ kind: 'pull-request', link })))
  }
  for (const [sessionId, links] of await readSessionIssues(scope, sessionIds, actor)) {
    bySession.get(sessionId)?.push(...links.map((link): SessionArtifact => ({ kind: 'issue', link })))
  }
  await readWorkArtifacts(scope, sessionIds, bySession, actor)
  await readLinkArtifacts(scope, sessionIds, bySession, actor)
  for (const items of bySession.values()) items.sort((a, b) => artifactLinkedAt(b) - artifactLinkedAt(a))
  return bySession
}

export async function readOwnSessionArtifacts(scope: RecordScope, sessionId: string, actor?: Actor): Promise<SessionArtifact[]> {
  return (await readArtifactsBySession(scope, [sessionId], actor)).get(sessionId) ?? []
}

export async function readSessionArtifacts(actor: Actor, sessionId: string, assertReadable: () => Promise<void>): Promise<SessionArtifacts> {
  const tree = await readVisibleSessionTree(actor, sessionId)
  if (tree.length === 0) await assertReadable()
  const children = tree.slice(1)
  const bySession = await readArtifactsBySession(recordScopeOf(actor.principal), [sessionId, ...children.map((child) => child.sessionId)])
  return {
    own: bySession.get(sessionId) ?? [],
    children: children.map((child) => ({
      sessionId: child.sessionId,
      title: child.customTitle ?? child.title,
      items: bySession.get(child.sessionId) ?? [],
    })),
  }
}
