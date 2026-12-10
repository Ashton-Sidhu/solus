import type { Activity } from '@solus/contracts/activity'
import type { Project } from '@solus/contracts/projects'
import { hostPathBaseName } from '@solus/contracts/host-path'

export function projectDividerName(activity: Extract<Activity, { kind: 'codebase_formed' }>, current: Pick<Project, 'name'> | undefined): string {
  return current?.name ?? activity.name
}

export function folderDividerName(activity: Extract<Activity, { kind: 'moved_to_folder' }>, holding: Pick<Project, 'name'> | undefined): string | undefined {
  if (activity.chat) return undefined
  return holding?.name ?? (hostPathBaseName(activity.path) || activity.path)
}
