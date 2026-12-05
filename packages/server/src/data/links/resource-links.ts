import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import { userKey, type Attribution } from '@solus/contracts/user'
import type { Db } from '../../db/database'
import { hostUserKey } from '../../host/host-user'
import { session } from '../sessions/schema'
import { works } from '../works/schema'
import { resourceLinks } from './schema'


export type LinkSourceKind = 'issue' | 'session'
export type LinkTargetKind = 'work' | 'plan' | 'pr' | 'automation' | 'session' | 'file' | 'app'
export type LinkRelation = 'works-on' | 'reference' | 'output' | 'member' | 'pull-request'
export type LinkProvenance = 'manual' | 'agent' | 'system' | 'branch' | 'created'
export type LinkStatus = 'active' | 'dismissed' | 'historical'

export const linkRelationSchema = z.enum(['works-on', 'reference', 'output', 'member', 'pull-request'])
export const linkProvenanceSchema = z.enum(['manual', 'agent', 'system', 'branch', 'created'])
export const linkStatusSchema = z.enum(['active', 'dismissed', 'historical'])
export const pullRequestStateSchema = z.enum(['open', 'closed', 'merged', 'missing'])
export type PullRequestState = z.infer<typeof pullRequestStateSchema>

export interface LinkEdge {
  sourceKind: LinkSourceKind
  sourceId: string
  targetKind: LinkTargetKind
  targetScope: string
  targetKey: string
}

export function edgeClause(edge: LinkEdge): SQL {
  return sql`resource_links.source_kind = ${edge.sourceKind} AND resource_links.source_id = ${edge.sourceId}
    AND resource_links.target_kind = ${edge.targetKind} AND resource_links.target_scope = ${edge.targetScope}
    AND resource_links.target_key = ${edge.targetKey}`
}

export function sourceClause(kind: LinkSourceKind, id: string): SQL {
  return sql`resource_links.source_kind = ${kind} AND resource_links.source_id = ${id}`
}

export function canonicalTargetScope(targetKind: LinkTargetKind, targetScope: string): string {
  if (targetKind === 'session') return ''
  if (targetKind === 'pr') return targetScope.trim().toLowerCase()
  return targetScope
}

export function provenanceOf(by: Attribution): LinkProvenance {
  if (by.kind === 'user') return 'manual'
  if (by.kind === 'agent') return 'agent'
  return 'system'
}

export function userIdOf(by: Attribution): string | null {
  if (by.kind === 'user') return userKey(by.user.id)
  if ((by.kind === 'agent' || by.kind === 'automation') && by.for) return userKey(by.for.id)
  return null
}

export async function creatorOf(by: Attribution, sourceOwner: () => Promise<string | null>): Promise<string> {
  return userIdOf(by) ?? await sourceOwner() ?? hostUserKey()
}

const ownerRowSchema = z.object({ created_by: z.string() })

export async function sessionOwner(db: Db, sessionId: string): Promise<string | null> {
  const row = ownerRowSchema.nullish().parse(await db.get(sql`SELECT created_by FROM ${session} WHERE session_id = ${sessionId}`))
  return row?.created_by ?? null
}

export function canonicalPullRequest(url: string | null | undefined, targetScope: string, targetKey: string): { repository: string; number: number } | null {
  const number = Number(targetKey)
  if (!Number.isSafeInteger(number) || number <= 0) return null
  const parsed = url ? parseGitHubPullRequestUrl(url) : null
  if (parsed && parsed.number === number) {
    const { host, owner, repo } = parsed.baseRepo
    return { repository: `${host}/${owner}/${repo}`.toLowerCase(), number }
  }
  const scope = targetScope.trim().toLowerCase()
  if (!scope || scope.startsWith('/') || scope.startsWith('\\') || /^[a-z]:[\\/]/.test(scope)) return null
  return { repository: scope, number }
}

export async function deleteEdgesOf(db: Db, kind: 'issue' | 'work' | 'session', id: string): Promise<void> {
  const target = sql`(resource_links.target_kind = ${kind} AND resource_links.target_key = ${id})`
  const clause = kind === 'work'
    ? target
    : kind === 'issue'
      ? sql`${sourceClause('issue', id)} OR ${target}`
      : sql`${sourceClause('session', id)} OR ${target} OR (resource_links.target_kind = 'plan' AND resource_links.target_scope = ${id})`
  await db.run(sql`DELETE FROM ${resourceLinks} WHERE ${clause}`)
}

export async function danglingEdgeCount(db: Db): Promise<number> {
  const row = z.object({ n: z.coerce.number() }).parse(await db.get(sql`
    SELECT COUNT(*) AS n FROM ${resourceLinks}
    WHERE (resource_links.source_kind = 'session' AND NOT EXISTS (SELECT 1 FROM ${session} WHERE session_records.session_id = resource_links.source_id))
      OR (resource_links.target_kind = 'work' AND NOT EXISTS (SELECT 1 FROM ${works} WHERE works.id = resource_links.target_key))
      OR (resource_links.target_kind = 'plan' AND NOT EXISTS (SELECT 1 FROM ${session} WHERE session_records.session_id = resource_links.target_scope))
  `))
  return row.n
}
