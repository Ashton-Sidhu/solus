import type { Activity } from '@solus/contracts/activity'
import type { Codebase } from '@solus/contracts/codebases'
import { hostPathBaseName } from '@solus/contracts/host-path'

export function codebaseDividerName(activity: Extract<Activity, { kind: 'codebase_formed' }>, current: Pick<Codebase, 'name'> | undefined): string {
  return current?.name ?? activity.name
}

export function folderDividerName(activity: Extract<Activity, { kind: 'moved_to_folder' }>, holding: Pick<Codebase, 'name'> | undefined): string | undefined {
  if (activity.chat) return undefined
  return holding?.name ?? (hostPathBaseName(activity.path) || activity.path)
}
