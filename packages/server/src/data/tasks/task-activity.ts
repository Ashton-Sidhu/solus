import type { Activity, TaskEventTarget } from '@solus/contracts/activity'
import type { IssueEventKind } from '@solus/contracts/task-types'
import type { Attribution } from '@solus/contracts/user'
import { newActivity } from '../activity/activity'

export const TASK_ACTIVITY_LIMIT = 200

export function taskChanged(
  taskId: string,
  by: Attribution,
  change: IssueEventKind,
  fields: { from?: string | null; to?: string | null; target?: TaskEventTarget } = {},
  now = Date.now(),
): Activity {
  return newActivity({ kind: 'issue', id: taskId }, by, { kind: 'task_changed', change, ...fields }, now)
}
