import { exactNameMatchesFirst } from '@solus/client-core/exact-name-match'
import { hostPathBaseName, hostPathKey } from '@solus/contracts/host-path'
import { safeProjectDirName } from '@solus/contracts/project-folder-name'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import type { DirectoryEntry, DirectoryListResult, FolderEntry, RecentProject, SetupGithubRepo } from '@solus/contracts/types'
import { matchesSearch } from '../../../lib/search-match'
import type { CloneIntent } from './clone-url'

const EMPTY_QUERY_LIMIT = 3
const PROJECTS_FOLDER_LIMIT = 100
const SEARCH_LIMIT = 6
const PATH_LIMIT = 8

export interface FolderOption {
  name: string
  path: string
  isRepo: boolean
}

export interface HostFolders {
  recent: FolderOption[]
  inProjectsFolder: FolderOption[]
}

export type FolderGroup = 'recent' | 'projects-folder' | 'match'

export interface RepositoryOption {
  cloneUrl: string
  name: string
  owner: string
  isPrivate: boolean
  updatedAt: string
  folderPath: string | null
}

export type HomeRow =
  | { key: string; kind: 'folder'; group: FolderGroup; folder: FolderOption }
  | { key: string; kind: 'repository'; origin: 'url' | 'github'; repository: RepositoryOption }
  | { key: string; kind: 'connect-github' }
  | { key: string; kind: 'new-folder'; name: string }

type HostProjects = readonly Pick<FolderEntry, 'path' | 'repositoryKey'>[]

function repositoryKeyOf(cloneUrl: string): string | null {
  return repositoryKeyFromRemoteUrl(cloneUrl)?.toLowerCase() ?? null
}

function folderOfRepository(cloneUrl: string, projects: HostProjects): string | null {
  const key = repositoryKeyOf(cloneUrl)
  return key ? (projects.find((project) => project.repositoryKey?.toLowerCase() === key)?.path ?? null) : null
}

export function repositoryOfIntent(intent: CloneIntent, projects: HostProjects): RepositoryOption | null {
  if (intent.kind !== 'clone-url' && intent.kind !== 'owner-repo') return null
  return {
    cloneUrl: intent.cloneUrl,
    name: intent.repoName,
    owner: repositoryKeyOf(intent.cloneUrl)?.split('/').slice(0, -1).join('/') ?? '',
    isPrivate: false,
    updatedAt: '',
    folderPath: folderOfRepository(intent.cloneUrl, projects),
  }
}

export function repositoriesOfGithub(repos: readonly SetupGithubRepo[], projects: HostProjects): RepositoryOption[] {
  return repos.map((repo) => ({
    cloneUrl: repo.cloneUrl,
    name: repo.name,
    owner: repo.fullName.split('/').slice(0, -1).join('/'),
    isPrivate: repo.private,
    updatedAt: repo.updatedAt,
    folderPath: folderOfRepository(repo.cloneUrl, projects),
  }))
}

export function searchRepositories(repositories: readonly RepositoryOption[], query: string): RepositoryOption[] {
  const matches = repositories.filter((repository) => matchesSearch(`${repository.owner}/${repository.name}`, query))
  return exactNameMatchesFirst(matches, query, (repository) => [repository.name, `${repository.owner}/${repository.name}`])
}

export function hostFolders(recents: readonly RecentProject[], projectsFolder: readonly DirectoryEntry[], projects: HostProjects): HostFolders {
  const repositoryPaths = new Set(projects.filter((project) => project.repositoryKey).map((project) => hostPathKey(project.path)))
  const entries = projectsFolder.filter((entry) => entry.isDir && !entry.name.startsWith('.'))
  for (const entry of entries) if (entry.isRepo) repositoryPaths.add(hostPathKey(entry.path))
  const isRepo = (path: string) => repositoryPaths.has(hostPathKey(path))
  return {
    recent: recents.map((recent) => ({ name: recent.folderName, path: recent.path, isRepo: isRepo(recent.path) })),
    inProjectsFolder: entries.map((entry) => ({ name: entry.name, path: entry.path, isRepo: isRepo(entry.path) })),
  }
}

function withoutFolders(folders: readonly FolderOption[], shown: readonly FolderOption[]): FolderOption[] {
  const shownPaths = new Set(shown.map((folder) => hostPathKey(folder.path)))
  return folders.filter((folder) => !shownPaths.has(hostPathKey(folder.path)))
}

function searchFolders({ recent, inProjectsFolder }: HostFolders, query: string): FolderOption[] {
  const folders = [...recent, ...withoutFolders(inProjectsFolder, recent)]
  const byName = folders.filter((folder) => matchesSearch(folder.name, query))
  const byPath = folders.filter((folder) => !byName.includes(folder) && matchesSearch(folder.path, query))
  return exactNameMatchesFirst([...byName, ...byPath], query, (folder) => [folder.name, hostPathBaseName(folder.path)]).slice(0, SEARCH_LIMIT)
}

function folderRows(folders: readonly FolderOption[], group: FolderGroup): HomeRow[] {
  return folders.map((folder) => ({ key: `folder:${folder.path}`, kind: 'folder', group, folder }))
}

export function foldersAtPath(listing: Pick<DirectoryListResult, 'currentPath' | 'entries' | 'error'>, leaf: string): FolderOption[] {
  if (listing.error) return []
  const prefix = leaf.toLowerCase()
  const children = listing.entries
    .filter((entry) => entry.isDir && entry.name.toLowerCase().startsWith(prefix) && (leaf.startsWith('.') || !entry.name.startsWith('.')))
    .map((entry) => ({ name: entry.name, path: entry.path, isRepo: entry.isRepo === true }))
    .sort((a, b) => Number(b.name.toLowerCase() === prefix) - Number(a.name.toLowerCase() === prefix))
  const folders = leaf
    ? children
    : [{ name: hostPathBaseName(listing.currentPath) || listing.currentPath, path: listing.currentPath, isRepo: false }, ...children]
  return folders.slice(0, PATH_LIMIT)
}

function hasFolderNamed({ recent, inProjectsFolder }: HostFolders, name: string): boolean {
  return [...recent, ...inProjectsFolder].some((folder) => folder.name.toLowerCase() === name.toLowerCase())
}

export function homeRows(options: {
  query: string
  pasted: RepositoryOption | null
  folders: HostFolders
  repositories: readonly RepositoryOption[]
  offersGithubConnect: boolean
  offersNewFolder: boolean
}): HomeRow[] {
  const { query, pasted, folders, repositories, offersGithubConnect, offersNewFolder } = options
  const isSearch = !!query.trim()
  const recent = isSearch ? [] : folders.recent.slice(0, EMPTY_QUERY_LIMIT)
  const rows: HomeRow[] = []
  if (pasted) rows.push({ key: `url:${pasted.cloneUrl}`, kind: 'repository', origin: 'url', repository: pasted })
  rows.push(...(isSearch ? folderRows(searchFolders(folders, query), 'match') : folderRows(recent, 'recent')))
  const pastedKey = pasted ? repositoryKeyOf(pasted.cloneUrl) : null
  const shown = repositories
    .filter((repository) => !pastedKey || repositoryKeyOf(repository.cloneUrl) !== pastedKey)
    .slice(0, isSearch ? SEARCH_LIMIT : EMPTY_QUERY_LIMIT)
  for (const repository of shown) {
    rows.push({ key: `github:${repository.cloneUrl}`, kind: 'repository', origin: 'github', repository })
  }
  if (offersGithubConnect && !pasted) rows.push({ key: 'connect-github', kind: 'connect-github' })
  if (!isSearch) rows.push(...folderRows(withoutFolders(folders.inProjectsFolder, recent).slice(0, PROJECTS_FOLDER_LIMIT), 'projects-folder'))
  const newFolder = offersNewFolder && isSearch && !pasted ? safeProjectDirName(query) : null
  if (newFolder && !hasFolderNamed(folders, newFolder)) rows.push({ key: 'new-folder', kind: 'new-folder', name: newFolder })
  return rows
}

export function pathRows(folders: readonly FolderOption[]): HomeRow[] {
  return folderRows(folders, 'match')
}
