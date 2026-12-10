import type { Project } from '@solus/contracts/projects'
import { projectIconSourceOf, type ProjectIconSource } from '@solus/client-core/project-icon'
import type { Place } from '@solus/contracts/types'
import { hostPathBaseName, isInsideHostPath, sameHostPath } from '@solus/contracts/host-path'


export interface ProjectChipHost {
  serverId: string
  label: string
  isReady: boolean
}

export interface ProjectChipRoot extends Place {
  name: string
  container: boolean
}

export interface ProjectChipHostRoots extends ProjectChipHost {
  roots: ProjectChipRoot[]
}

export interface ProjectChipOption {
  id: string
  name: string
  icon: ProjectIconSource
  isCurrent: boolean
  holdsProject: boolean
  roots: ProjectChipRoot[]
  otherHosts: ProjectChipHostRoots[]
  containerAbove: ProjectChipRoot | null
  note: string | null
}

export type ProjectChoiceStep =
  | { kind: 'keep' }
  | { kind: 'open'; root: ProjectChipRoot }
  | { kind: 'none' }

export const NO_FOLDER_ON_CLIENT_NOTE = 'No folder on a connected host'

interface ChipRun {
  serverId: string
  projectPath: string | null
  projectId: string | null
}

export function projectChipOptions(
  projects: readonly Project[],
  run: ChipRun,
  hostOf: (hostId: string) => ProjectChipHost | null,
): ProjectChipOption[] {
  return projects.map((project): ProjectChipOption => {
    const byHost = new Map<string, ProjectChipHostRoots>()
    for (const root of project.roots) {
      const host = hostOf(root.hostId)
      if (!host) continue
      const name = root.name || hostPathBaseName(root.path) || root.path
      const chipRoot: ProjectChipRoot = { serverId: host.serverId, path: root.path, name, container: root.container === true }
      const entry = byHost.get(host.serverId) ?? { ...host, roots: [] }
      byHost.set(host.serverId, entry)
      entry.roots.push(chipRoot)
    }
    const roots = byHost.get(run.serverId)?.roots ?? []
    const otherHosts = [...byHost.values()].filter((host) => host.serverId !== run.serverId)
    const holder = holderOf(roots, run.projectPath)
    return {
      id: project.id,
      name: project.name,
      icon: projectIconSourceOf(project),
      isCurrent: project.id === run.projectId,
      holdsProject: holder !== null,
      roots,
      otherHosts,
      containerAbove: holder?.container && !sameHostPath(holder.path, run.projectPath ?? '') ? holder : null,
      note: noteOf(roots.length, otherHosts),
    }
  })
}

function holderOf(roots: readonly ProjectChipRoot[], projectPath: string | null): ProjectChipRoot | null {
  return projectPath ? roots.find((root) => isInsideHostPath(root.path, projectPath)) ?? null : null
}

function noteOf(rootsOnRunHost: number, otherHosts: readonly ProjectChipHostRoots[]): string | null {
  if (rootsOnRunHost > 0) return null
  const readyHost = otherHosts.find((host) => host.isReady)
  if (readyHost) return `On ${readyHost.label}`
  return otherHosts[0] ? `${otherHosts[0].label} · offline` : NO_FOLDER_ON_CLIENT_NOTE
}

export function projectChoiceStep(option: ProjectChipOption): ProjectChoiceStep {
  if (option.containerAbove) return { kind: 'open', root: option.containerAbove }
  if (option.holdsProject) return { kind: 'keep' }
  if (option.roots.length > 0) return { kind: 'open', root: option.roots[0]! }
  const readyRoot = option.otherHosts.find((host) => host.isReady)?.roots[0]
  return readyRoot ? { kind: 'open', root: readyRoot } : { kind: 'none' }
}

export function automaticProject(current: string | null, holding: readonly Project[] | null): string | null | undefined {
  if (current) return null
  if (!holding || holding.length === 0) return undefined
  return holding.length === 1 ? holding[0]!.id : null
}

export interface ChipAtRest {
  kind: 'project' | 'folder'
  name: string
  note: string | null
}

export interface ChipProjectRun {
  holding?: readonly Project[]
  refuses?: boolean
}

export function chipAtRest(projectLabel: string, current: Project | undefined, run: ChipProjectRun = {}): ChipAtRest {
  if (current) return { kind: 'project', name: current.name, note: null }
  const asksChoice = !run.refuses && (run.holding?.length ?? 0) > 1
  return {
    kind: 'folder',
    name: projectLabel,
    note: asksChoice ? 'Choose project' : null,
  }
}

export function marksProjectRow(chip: ChipAtRest, rowKey: string, currentProjectKey: string): boolean {
  return chip.kind === 'folder' && rowKey === currentProjectKey
}

export function chipHint(chip: ChipAtRest, works: { folder: string; host: string }): string | null {
  return chip.kind === 'project' ? `${chip.name} · ${works.folder} on ${works.host}` : null
}
