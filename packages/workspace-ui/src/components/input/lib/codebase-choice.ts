import type { Codebase } from '@solus/contracts/codebases'
import { codebaseMark, type CodebaseMark } from '@solus/contracts/codebase-badge'
import type { Place } from '@solus/contracts/types'
import { hostPathBaseName, isInsideHostPath, sameHostPath } from '@solus/contracts/host-path'


export interface CodebaseChipHost {
  serverId: string
  label: string
  isReady: boolean
}

export interface CodebaseChipRoot extends Place {
  name: string
  container: boolean
}

export interface CodebaseChipFolder {
  name: string
  hostLabel: string | null
}
export const CODEBASE_TOOLTIP_FOLDERS_MAX = 8

export interface CodebaseChipHostRoots extends CodebaseChipHost {
  roots: CodebaseChipRoot[]
}

export interface CodebaseChipOption {
  id: string
  name: string
  mark: CodebaseMark
  isCurrent: boolean
  holdsProject: boolean
  roots: CodebaseChipRoot[]
  otherHosts: CodebaseChipHostRoots[]
  containerAbove: CodebaseChipRoot | null
  folders: CodebaseChipFolder[]
  note: string | null
}

export type CodebaseChoiceStep =
  | { kind: 'keep' }
  | { kind: 'open'; root: CodebaseChipRoot }
  | { kind: 'none' }

export const NO_FOLDER_ON_CLIENT_NOTE = 'No folder on a connected host'

interface ChipRun {
  serverId: string
  projectPath: string | null
  codebaseId: string | null
}

export function codebaseChipOptions(
  codebases: readonly Codebase[],
  run: ChipRun,
  hostOf: (installationId: string) => CodebaseChipHost | null,
  repositoriesIn: (codebaseId: string, root: CodebaseChipRoot) => readonly string[] | null = () => null,
): CodebaseChipOption[] {
  return codebases.map((codebase): CodebaseChipOption => {
    const byHost = new Map<string, CodebaseChipHostRoots>()
    const folders: CodebaseChipFolder[] = []
    for (const root of codebase.roots) {
      const host = hostOf(root.installationId)
      const name = root.name || hostPathBaseName(root.path) || root.path
      if (!host) {
        folders.push({ name, hostLabel: null })
        continue
      }
      const chipRoot: CodebaseChipRoot = { serverId: host.serverId, path: root.path, name, container: root.container === true }
      const entry = byHost.get(host.serverId) ?? { ...host, roots: [] }
      byHost.set(host.serverId, entry)
      entry.roots.push(chipRoot)
      folders.push(...foldersOfRoot(chipRoot, host.label, chipRoot.container ? repositoriesIn(codebase.id, chipRoot) : null))
    }
    const roots = byHost.get(run.serverId)?.roots ?? []
    const otherHosts = [...byHost.values()].filter((host) => host.serverId !== run.serverId)
    const holder = holderOf(roots, run.projectPath)
    return {
      id: codebase.id,
      name: codebase.name,
      mark: codebaseMark(codebase),
      isCurrent: codebase.id === run.codebaseId,
      holdsProject: holder !== null,
      roots,
      otherHosts,
      containerAbove: holder?.container && !sameHostPath(holder.path, run.projectPath ?? '') ? holder : null,
      folders,
      note: noteOf(roots.length, otherHosts),
    }
  })
}

function foldersOfRoot(root: CodebaseChipRoot, hostLabel: string, repositories: readonly string[] | null): CodebaseChipFolder[] {
  if (!repositories?.length) return [{ name: root.name, hostLabel }]
  return repositories.map((path) => ({ name: hostPathBaseName(path) || path, hostLabel }))
}

function holderOf(roots: readonly CodebaseChipRoot[], projectPath: string | null): CodebaseChipRoot | null {
  return projectPath ? roots.find((root) => isInsideHostPath(root.path, projectPath)) ?? null : null
}

function noteOf(rootsOnRunHost: number, otherHosts: readonly CodebaseChipHostRoots[]): string | null {
  if (rootsOnRunHost > 0) return null
  const readyHost = otherHosts.find((host) => host.isReady)
  if (readyHost) return `On ${readyHost.label}`
  return otherHosts[0] ? `${otherHosts[0].label} · offline` : NO_FOLDER_ON_CLIENT_NOTE
}

export interface CodebaseTooltip {
  name: string
  folders: { name: string; host: string | null }[]
  more: number
}

export function codebaseTooltip(codebase: Pick<CodebaseChipOption, 'name' | 'folders'>): CodebaseTooltip {
  return {
    name: codebase.name,
    folders: codebase.folders.slice(0, CODEBASE_TOOLTIP_FOLDERS_MAX).map((folder) => ({ name: folder.name, host: folder.hostLabel })),
    more: Math.max(0, codebase.folders.length - CODEBASE_TOOLTIP_FOLDERS_MAX),
  }
}

export function codebaseChoiceStep(option: CodebaseChipOption): CodebaseChoiceStep {
  if (option.containerAbove) return { kind: 'open', root: option.containerAbove }
  if (option.holdsProject) return { kind: 'keep' }
  if (option.roots.length > 0) return { kind: 'open', root: option.roots[0]! }
  const readyRoot = option.otherHosts.find((host) => host.isReady)?.roots[0]
  return readyRoot ? { kind: 'open', root: readyRoot } : { kind: 'none' }
}

export function automaticCodebase(current: string | null, holding: readonly Codebase[] | null): string | null | undefined {
  if (current) return null
  if (!holding || holding.length === 0) return undefined
  return holding.length === 1 ? holding[0]!.id : null
}

export interface ChipAtRest {
  kind: 'codebase' | 'project'
  name: string
  note: string | null
}

export interface ChipProjectRun {
  holding?: readonly Codebase[]
  refuses?: boolean
}

export function chipAtRest(projectLabel: string, current: Codebase | undefined, run: ChipProjectRun = {}): ChipAtRest {
  if (current) return { kind: 'codebase', name: current.name, note: null }
  const asksChoice = !run.refuses && (run.holding?.length ?? 0) > 1
  return {
    kind: 'project',
    name: projectLabel,
    note: asksChoice ? 'Choose project' : null,
  }
}

export function marksProjectRow(chip: ChipAtRest, rowKey: string, currentProjectKey: string): boolean {
  return chip.kind === 'project' && rowKey === currentProjectKey
}

export function chipHint(chip: ChipAtRest, works: { folder: string; host: string }): string | null {
  return chip.kind === 'codebase' ? `${chip.name} · ${works.folder} on ${works.host}` : null
}
