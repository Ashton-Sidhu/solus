import type { Activity } from '@solus/contracts/activity'
import type { Codebase } from '@solus/contracts/codebases'

export function codebaseDividerName(activity: Extract<Activity, { kind: 'codebase_formed' }>, current: Pick<Codebase, 'name'> | undefined): string {
  return current?.name ?? activity.name
}
