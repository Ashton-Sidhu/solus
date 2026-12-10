import type { Project } from '@solus/contracts/projects'
import type { Place } from '@solus/contracts/types'

interface ProjectRules {
  isContainerRoot: (folder: Place) => boolean
  projectOf: (projectId: string) => Project | undefined
}

let provided: ProjectRules | null = null

export function provideProjectRules(rules: ProjectRules): void {
  provided = rules
}

export function isContainerRootOnClient(folder: Place): boolean {
  return provided ? provided.isContainerRoot(folder) : false
}

export function projectOnClient(projectId: string): Project | undefined {
  return provided?.projectOf(projectId)
}
