import type { Activity, TaskEventTarget } from '@solus/contracts/activity'
import type { IssueEventKind } from '@solus/contracts/task-types'
import type { Attribution } from '@solus/contracts/user'
import { sql, type SQL } from 'drizzle-orm'
import type { Actor } from '../../admission/actor'
import type { Db } from '../../db/database'
import { newActivity } from '../activity/activity'
import { visibleIssueTarget } from '../links/visible-links'

export const TASK_ACTIVITY_LIMIT = 200

export function visibleTaskActivity(actor: Actor, db: Db): SQL {
  const ofTarget = (field: 'kind' | 'scope' | 'key') => db.engine === 'postgres'
    ? sql`data::jsonb #>> ${sql.raw(`'{target,${field}}'`)}`
    : sql`json_extract(data, ${sql.raw(`'$.target.${field}'`)})`
  return visibleIssueTarget(actor, {
    kind: ofTarget('kind'),
    scope: ofTarget('scope'),
    key: ofTarget('key'),
    organization: sql`activity.organization_id`,
    owner: sql`activity.created_by`,
    issueId: sql`activity.subject_id`,
  })
}

export function taskChanged(
  taskId: string,
  by: Attribution,
  change: IssueEventKind,
  fields: { from?: string | null; to?: string | null; target?: TaskEventTarget } = {},
  now = Date.now(),
): Activity {
  return newActivity({ kind: 'issue', id: taskId }, by, { kind: 'task_changed', change, ...fields }, now)
}
