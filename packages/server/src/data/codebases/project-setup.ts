import type { Codebase } from '@solus/contracts/codebases'
import type { ProjectSetup } from '@solus/contracts/shared-projects'
import { sharedProjectCopy } from '../shared-projects/copies'

export function projectSetupOf(codebase: Codebase): ProjectSetup | null {
  const projectId = codebase.project?.projectId
  if (projectId) return sharedProjectCopy(projectId)?.setup ?? null
  return codebase.project?.setup ?? null
}
