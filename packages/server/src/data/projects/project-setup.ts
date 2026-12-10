import type { Project } from '@solus/contracts/projects'
import type { ProjectSetup } from '@solus/contracts/shared-projects'
import { sharedProjectCopy } from '../shared-projects/copies'

export function projectSetupOf(project: Project): ProjectSetup | null {
  const sharedProjectId = project.details?.sharedProjectId
  if (sharedProjectId) return sharedProjectCopy(sharedProjectId)?.setup ?? null
  return project.details?.setup ?? null
}
