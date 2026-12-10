import { projectRootKey } from '@solus/client-core/projects'
import type { ProjectIconSource } from '@solus/client-core/project-icon'
import type { ProjectRoot } from '@solus/contracts/projects'
import type { ProjectBadge } from '@solus/contracts/project-badge'
import type { ProjectRepository } from '@solus/contracts/shared-projects'
import type { Place } from '@solus/contracts/types'
import type { ShareChoice } from '../../../contexts/projects/project-drafts'

export type DraftFolder =
  | { kind: 'here'; key: string; name: string; root: ProjectRoot }
  | { kind: 'clone'; key: string; name: string; repository: ProjectRepository }
  | { kind: 'new'; key: string; name: string; place: Place; root: ProjectRoot }

export function draftFolderOfRoot(root: ProjectRoot): DraftFolder {
  return { kind: 'here', key: projectRootKey(root), name: root.name, root }
}

export function draftCloneKey(repositoryKey: string): string {
  return `repository:${repositoryKey.toLowerCase()}`
}

export function draftFolderOfRepository(repository: ProjectRepository): DraftFolder {
  return { kind: 'clone', key: draftCloneKey(repository.repositoryKey), name: repository.name, repository }
}

export function draftFolderToMake(name: string, place: Place, hostId: string): DraftFolder {
  const root: ProjectRoot = { hostId, path: place.path, name }
  return { kind: 'new', key: projectRootKey(root), name, place, root }
}

function repositoryKeyOf(folder: DraftFolder): string | null {
  if (folder.kind === 'clone') return folder.repository.repositoryKey.toLowerCase()
  return folder.root.repositoryKey?.toLowerCase() ?? null
}

export function withDraftFolder(folders: readonly DraftFolder[], folder: DraftFolder): DraftFolder[] {
  const repositoryKey = repositoryKeyOf(folder)
  const isHeld = folders.some((held) => held.key === folder.key || (repositoryKey !== null && repositoryKeyOf(held) === repositoryKey))
  return isHeld ? [...folders] : [...folders, folder]
}

export function draftRoots(folders: readonly DraftFolder[]): ProjectRoot[] {
  return folders.flatMap((folder) => (folder.kind === 'clone' ? [] : [folder.root]))
}

export function draftRepositories(folders: readonly DraftFolder[]): ProjectRepository[] {
  return folders.flatMap((folder) => (folder.kind === 'clone' ? [folder.repository] : []))
}

function firstWord(name: string): string {
  return name.split(/[-_.\s]+/).find(Boolean) ?? ''
}

export function suggestedProjectName(folderNames: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const name of folderNames) {
    const word = firstWord(name).toLowerCase()
    if (word.length > 1) counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const shared = [...counts].reduce<[string, number] | null>((best, entry) => (entry[1] > (best?.[1] ?? 1) ? entry : best), null)
  return shared ? shared[0].charAt(0).toUpperCase() + shared[0].slice(1) : folderNames[0] ?? ''
}

export function draftIcon(name: string, badge: ProjectBadge | undefined, folders: readonly DraftFolder[]): ProjectIconSource {
  return { name, badge, roots: draftRoots(folders), repositories: draftRepositories(folders) }
}

function namesText(names: readonly string[]): string {
  return names.length === 1 ? names[0] ?? '' : `${names.length} folders`
}

export function draftNote(folders: readonly DraftFolder[], share: ShareChoice): string {
  if (folders.length === 0) return 'Its folders give it a name and an icon'
  const clones = draftRepositories(folders).map((repository) => repository.name)
  const onlyYours = folders.filter((folder) => repositoryKeyOf(folder) === null).map((folder) => folder.name)
  if (share.kind !== 'only-me' && onlyYours.length > 0) return `Only you will see ${namesText(onlyYours)}`
  if (clones.length > 0) return `${namesText(clones)} ${clones.length === 1 ? 'clones' : 'clone'} after you create it`
  return folders.length === 1 ? '1 folder' : `${folders.length} folders`
}
