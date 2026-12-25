import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Actor } from '../../admission/actor'
import { recordScopeOf } from '../../admission/principal'
import { getDatabase } from '../../db/database'
import { activity } from '../activity/schema'
import { scopeClause } from '../scope'
import { visibleTaskActivity } from '../tasks/task-activity'
import { resourceLinks } from './schema'
import { visibleIssueLink, visibleSessionId } from './visible-links'

const issueRowSchema = z.object({ issue_id: z.string() })
const numberRowSchema = z.object({ number: z.coerce.number() })

/** The issues `taskAttachments` has a link or an activity of for this reader. */
export async function readableIssueIds(actor: Actor, issueIds: readonly string[]): Promise<Set<string>> {
  if (!issueIds.length) return new Set()
  const db = getDatabase()
  const named = sql`(${sql.join(issueIds.map((id) => sql`${id}`), sql`, `)})`
  const rows = issueRowSchema.array().parse(await db.all(sql`
    SELECT resource_links.source_id AS issue_id FROM ${resourceLinks}
    WHERE resource_links.source_kind = 'issue' AND resource_links.source_id IN ${named} AND ${visibleIssueLink(actor)}
    UNION
    SELECT activity.subject_id AS issue_id FROM ${activity}
    WHERE activity.subject_kind = 'issue' AND activity.subject_id IN ${named}
      AND ${scopeClause(recordScopeOf(actor.principal), sql`activity.organization_id`)} AND ${visibleTaskActivity(actor, db)}
  `))
  return new Set(rows.map((row) => row.issue_id))
}

/** The pull requests this reader sees on a session or an issue. */
export async function readablePullRequests(actor: Actor, repository: string, numbers: readonly number[]): Promise<Set<number>> {
  if (!numbers.length) return new Set()
  const rows = numberRowSchema.array().parse(await getDatabase().all(sql`
    SELECT DISTINCT resource_links.number FROM ${resourceLinks}
    WHERE resource_links.target_kind = 'pr' AND resource_links.repository = ${repository.toLowerCase()}
      AND resource_links.number IN (${sql.join(numbers.map((number) => sql`${number}`), sql`, `)}) AND resource_links.status = 'active'
      AND CASE resource_links.source_kind
        WHEN 'session' THEN ${visibleSessionId(actor, sql`resource_links.source_id`, sql`resource_links.organization_id`)}
        WHEN 'issue' THEN ${visibleIssueLink(actor)}
        ELSE 1 = 0 END
  `))
  return new Set(rows.map((row) => row.number))
}
