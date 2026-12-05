import { projectRootOfPath } from '../../git/task-folder-store'
import { resolveProjectRoot } from '../../project-config/project-config'

export function resolveAutomationCwd(
  explicitCwd: string | undefined,
  activeCwd: string | undefined,
): string {
  if (explicitCwd?.trim()) return explicitCwd
  return resolveProjectRoot(projectRootOfPath(activeCwd ?? '~'))
}
