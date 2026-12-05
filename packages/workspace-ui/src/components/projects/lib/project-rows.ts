import { codebaseMark, type CodebaseMark } from '@solus/contracts/codebase-badge'
import { projectHereText } from '@solus/contracts/shared-projects'
import { canDeleteProject, hereStateOf, type ProjectItem } from '../../../contexts/project-list/project-list'
import { absoluteTime, compactRelativeTime, initialsFor, type ListPerson } from '../../ui/list-page/list-page'
import { folderNamesText } from './project-view'

export const PROJECT_LIST_ROW_HEIGHT = 62

export type ProjectSort = 'name' | 'changed'

export const PROJECT_SORT_OPTIONS: { value: ProjectSort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'changed', label: 'Last changed' },
]

export interface ProjectRowSpec {
  key: string
  name: string
  mark: CodebaseMark
  folders: string
  here: string | null
  isSetUpHere: boolean
  person: ListPerson | null
  changedAt: number | null
  time: string
  timeTitle: string | undefined
  canDelete: boolean
}

export interface ProjectGroupSpec {
  key: string
  label: string
  rows: ProjectRowSpec[]
}

export interface ProjectRowContext {
  installationIdHere: string | null
  hostNameHere: string
  hostNameOf: (installationId: string) => string | null
  organizationName: string
  teamName: (teamId: string | null) => string | null
  now: number
}

interface AccessSection {
  key: string
  label: string
  order: number
}

function accessSectionOf(item: ProjectItem, context: Pick<ProjectRowContext, 'organizationName' | 'teamName'>): AccessSection {
  if (item.visibility === 'team') return { key: `team:${item.teamId ?? ''}`, label: context.teamName(item.teamId) ?? 'A team', order: 0 }
  if (item.visibility === 'organization') return { key: 'organization', label: `Everyone at ${context.organizationName}`, order: 1 }
  if (item.visibility === 'private') return { key: 'only-you', label: 'Only you', order: 2 }
  return { key: 'shared', label: 'Shared', order: 3 }
}

function changedAtOf(item: ProjectItem): number | null {
  if (item.folder) return Math.max(0, ...item.folder.checkouts.map((checkout) => checkout.lastSeenAt)) || null
  return item.sharedProject?.updatedAt ?? item.codebase?.updatedAt ?? null
}

interface HereFacts {
  text: string | null
  isSetUp: boolean
}

function elsewhereText(installationIds: readonly string[], hostNameOf: ProjectRowContext['hostNameOf']): string | null {
  const names = installationIds.flatMap((installationId) => hostNameOf(installationId) ?? [])
  if (names.length === 0) {
    if (installationIds.length === 0) return null
    return installationIds.length === 1 ? 'On another computer' : `On ${installationIds.length} other computers`
  }
  const others = installationIds.length - 1
  return others === 0 ? `On ${names[0]}` : `On ${names[0]} and ${others} more`
}

function hereOf(item: ProjectItem, context: Pick<ProjectRowContext, 'installationIdHere' | 'hostNameHere' | 'hostNameOf'>): HereFacts {
  const roots = item.roots
  const state = hereStateOf(item.repositories, roots, context.installationIdHere)
  if (state) return { text: projectHereText(state, context.hostNameHere), isSetUp: state.kind === 'ready' }
  if (roots.some((root) => root.installationId === context.installationIdHere)) return { text: `On ${context.hostNameHere}`, isSetUp: true }
  const elsewhere = [...new Set(roots.map((root) => root.installationId))]
  return { text: elsewhereText(elsewhere, context.hostNameOf), isSetUp: false }
}

export function projectRow(item: ProjectItem, context: ProjectRowContext): ProjectRowSpec {
  const here = hereOf(item, context)
  const changedAt = changedAtOf(item)
  const creatorName = item.sharedProject?.createdByName ?? null
  return {
    key: item.id,
    name: item.name,
    mark: codebaseMark(item),
    folders: folderNamesText(item),
    here: here.text,
    isSetUpHere: here.isSetUp,
    person: item.sharedProject ? { id: item.sharedProject.createdBy, initials: initialsFor(creatorName ?? 'Member'), name: creatorName ?? undefined } : null,
    changedAt,
    time: changedAt === null ? '' : compactRelativeTime(changedAt, context.now),
    timeTitle: changedAt === null ? undefined : absoluteTime(changedAt),
    canDelete: canDeleteProject(item),
  }
}

function compareRows(sort: ProjectSort) {
  return (a: ProjectRowSpec, b: ProjectRowSpec): number =>
    (sort === 'changed' ? (b.changedAt ?? 0) - (a.changedAt ?? 0) : 0) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key)
}

export function projectGroups(items: readonly ProjectItem[], context: ProjectRowContext, sort: ProjectSort): ProjectGroupSpec[] {
  const sections = new Map<string, AccessSection & { rows: ProjectRowSpec[] }>()
  for (const item of items) {
    const section = accessSectionOf(item, context)
    const held = sections.get(section.key) ?? { ...section, rows: [] }
    held.rows.push(projectRow(item, context))
    sections.set(section.key, held)
  }
  return [...sections.values()]
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
    .map(({ key, label, rows }) => ({ key, label, rows: rows.sort(compareRows(sort)) }))
}

export function onlyNotSetUp(groups: readonly ProjectGroupSpec[]): ProjectGroupSpec[] {
  return groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => !row.isSetUpHere) }))
    .filter((group) => group.rows.length > 0)
}

export function rowKeysInOrder(groups: readonly ProjectGroupSpec[]): string[] {
  return groups.flatMap((group) => group.rows.map((row) => row.key))
}
