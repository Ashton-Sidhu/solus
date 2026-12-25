import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { PullRequest } from '@solus/contracts/providers'
import type { Db } from '../../db/database'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { createLogger } from '../../logger'
import { captureActingScope, type ActingScope } from '../../connection-credentials/acting-scope'
import { scopeClause } from '../scope'
import { pullRequestObservations, resourceLinks } from './schema'
import { pullRequestStateSchema, type PullRequestState } from './resource-links'

const log = createLogger('main', 'pull-request-observations')


export function authorityKeyOf(scope: ActingScope | null): string {
  return scope?.personKey ? `person:${scope.personKey}` : 'host'
}

export function keepsSession(state: PullRequestState | null): 0 | 1 {
  return state === null || state === 'open' ? 1 : 0
}

export const OBSERVATION_JOIN: SQL = sql`LEFT JOIN ${pullRequestObservations} AS o
  ON o.organization_id = resource_links.organization_id AND o.authority_key = resource_links.authority_key
  AND o.repository = resource_links.repository AND o.number = resource_links.number`

export const OBSERVATION_ROW_COLUMNS = {
  pr_state: pullRequestStateSchema.nullable(),
  pr_draft: z.number().nullable(),
  pr_title: z.string().nullable(),
  pr_updated_at: z.string().nullable(),
}
export const observationColumnsSchema = z.object(OBSERVATION_ROW_COLUMNS)
export type ObservationColumns = z.infer<typeof observationColumnsSchema>

export const OBSERVATION_COLUMNS: SQL = sql`o.state AS pr_state, o.draft AS pr_draft, o.title AS pr_title, o.updated_at AS pr_updated_at`

const latestRowSchema = z.object({ authority_key: z.string(), state: pullRequestStateSchema })

export async function latestObservation(db: Db, organizationId: string, repository: string, number: number): Promise<{ authorityKey: string; state: PullRequestState } | null> {
  const row = latestRowSchema.nullish().parse(await db.get(sql`
    SELECT authority_key, state FROM ${pullRequestObservations}
    WHERE organization_id = ${organizationId} AND repository = ${repository} AND number = ${number}
    ORDER BY observed_at DESC LIMIT 1
  `))
  return row ? { authorityKey: row.authority_key, state: row.state } : null
}

export interface ObservationWrite {
  repository: string
  number: number
  scopes: readonly string[]
  pullRequest: PullRequest | null
  authorityKey?: string
  /** Whose links learn it. Absent on a host, where every link has the same owner. */
  organizationId?: string
  now?: number
}

const edgeRowSchema = z.object({
  organization_id: z.string(),
  source_kind: z.string(),
  source_id: z.string(),
  target_scope: z.string(),
  repository: z.string().nullable(),
  title: z.string(),
  pinned: z.number(),
})

const aliasRowSchema = z.object({ title: z.string(), pinned: z.number() })

export async function recordObservation(db: Db, write: ObservationWrite): Promise<{ sessionIds: string[]; tasks: Map<string, Set<string>> }> {
  const repository = write.repository.toLowerCase()
  const authority = write.authorityKey ?? authorityKeyOf(captureActingScope())
  const key = String(write.number)
  const scopes = [...new Set([repository, ...write.scopes.map((scope) => scope.toLowerCase())])]
  const inScope = scopeClause(write.organizationId ?? ANY_ORGANIZATION, sql`resource_links.organization_id`)
  return db.transaction(async (tx) => {
    const named = sql`${inScope} AND resource_links.target_kind = 'pr' AND resource_links.target_key = ${key}
      AND (resource_links.target_scope IN (${sql.join(scopes.map((scope) => sql`${scope}`), sql`, `)})
        OR (resource_links.repository = ${repository} AND resource_links.number = ${write.number}))`
    const edges = edgeRowSchema.array().parse(await tx.all(sql`
      SELECT organization_id, source_kind, source_id, target_scope, repository, title, pinned FROM ${resourceLinks} WHERE ${named}
    `))
    const tasks = new Map<string, Set<string>>()
    if (!edges.length) return { sessionIds: [], tasks }

    const pullRequest = write.pullRequest
    const state: PullRequestState = pullRequest ? pullRequest.state : 'missing'
    const now = write.now ?? Date.now()
    for (const organizationId of new Set(edges.map((edge) => edge.organization_id))) {
      await tx.run(sql`
        INSERT INTO ${pullRequestObservations}(organization_id, authority_key, repository, number, state, draft, title, updated_at, observed_at)
        VALUES (${organizationId}, ${authority}, ${repository}, ${write.number}, ${state},
          ${pullRequest ? (pullRequest.draft ? 1 : 0) : null}, ${pullRequest?.title ?? ''}, ${pullRequest?.updatedAt ?? null}, ${now})
        ON CONFLICT(organization_id, authority_key, repository, number) DO UPDATE SET
          state = excluded.state, draft = excluded.draft, updated_at = excluded.updated_at, observed_at = excluded.observed_at,
          title = CASE WHEN excluded.state = 'missing' THEN pull_request_observations.title ELSE excluded.title END
      `)
    }

    for (const edge of edges) {
      if (edge.repository !== null) continue
      const held = aliasRowSchema.nullish().parse(await tx.get(sql`
        SELECT title, pinned FROM ${resourceLinks}
        WHERE ${inScope} AND resource_links.source_kind = ${edge.source_kind} AND resource_links.source_id = ${edge.source_id}
          AND resource_links.target_kind = 'pr' AND resource_links.repository = ${repository} AND resource_links.number = ${write.number}
          AND resource_links.target_scope <> ${edge.target_scope}
        LIMIT 1
      `))
      if (held && (held.title !== edge.title || held.pinned !== edge.pinned)) {
        log.warn('resource_link_alias_conflict', { sourceKind: edge.source_kind, sourceId: edge.source_id, targetScope: edge.target_scope, repository, number: write.number })
        continue
      }
      await tx.run(sql`
        UPDATE ${resourceLinks} SET repository = ${repository}, number = ${write.number}
        WHERE ${inScope} AND resource_links.source_kind = ${edge.source_kind} AND resource_links.source_id = ${edge.source_id}
          AND resource_links.target_kind = 'pr' AND resource_links.target_scope = ${edge.target_scope} AND resource_links.target_key = ${key}
      `)
    }

    const bit = keepsSession(state)
    await tx.run(sql`
      UPDATE ${resourceLinks} SET authority_key = ${authority},
        keeps_session = CASE WHEN resource_links.source_kind = 'session' AND resource_links.relation = 'pull-request' AND resource_links.status = 'active' THEN ${bit} ELSE 0 END
      WHERE ${inScope} AND resource_links.target_kind = 'pr' AND resource_links.repository = ${repository} AND resource_links.number = ${write.number}
        AND (COALESCE(resource_links.authority_key, '') <> ${authority}
          OR resource_links.keeps_session <> CASE WHEN resource_links.source_kind = 'session' AND resource_links.relation = 'pull-request' AND resource_links.status = 'active' THEN ${bit} ELSE 0 END)
    `)
    for (const edge of edges) {
      if (edge.source_kind !== 'issue') continue
      const organizations = tasks.get(edge.source_id) ?? new Set()
      tasks.set(edge.source_id, organizations.add(edge.organization_id))
    }
    return { sessionIds: [...new Set(edges.filter((edge) => edge.source_kind === 'session').map((edge) => edge.source_id))], tasks }
  })
}

const stateRowSchema = z.object({ state: pullRequestStateSchema })

export async function pullRequestObservedMerged(db: Db, repository: string, number: number): Promise<boolean> {
  const rows = stateRowSchema.array().parse(await db.all(sql`
    SELECT state FROM ${pullRequestObservations} WHERE repository = ${repository.toLowerCase()} AND number = ${number}
  `))
  return rows.some((row) => row.state === 'merged')
}
