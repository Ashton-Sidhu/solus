import { isKeptFolderKey, type ProjectPublishFolderRequest } from '@solus/contracts/kept-folders'
import type { ProjectFolder } from '@solus/client-core/project-folders'

export type FolderChoice = 'keep-in-solus' | 'publish' | 'keep-on-host'

export type FolderPlace = 'repository' | 'kept' | 'host'

export function folderPlaceOf(folder: Pick<ProjectFolder, 'repositoryKey'>): FolderPlace {
  if (!folder.repositoryKey) return 'host'
  return isKeptFolderKey(folder.repositoryKey) ? 'kept' : 'repository'
}

export function foldersToChoose(folders: readonly ProjectFolder[]): ProjectFolder[] {
  return folders.filter((folder) => folderPlaceOf(folder) === 'host' && folder.roots.length > 0)
}

export function defaultFolderChoices(folders: readonly ProjectFolder[]): Map<string, FolderChoice> {
  return new Map(foldersToChoose(folders).map((folder) => [folder.key, 'keep-in-solus']))
}

export function publishRequestOf(folder: Pick<ProjectFolder, 'name'>): ProjectPublishFolderRequest {
  const name = folder.name.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'folder'
  return { name: name.slice(0, 100), private: true }
}

export const FOLDER_CHOICES: readonly FolderChoice[] = ['keep-in-solus', 'publish', 'keep-on-host']

export function folderChoiceOf(value: string): FolderChoice | null {
  return FOLDER_CHOICES.find((choice) => choice === value) ?? null
}
