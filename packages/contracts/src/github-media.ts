
import type { RepoRef } from './providers'

const RAW_HOST = 'raw.githubusercontent.com'
const LFS_HOST = 'media.githubusercontent.com'
const ATTACHMENT_PATH_PATTERN = /^\/user-attachments\/assets\/[\w-]+$/u
const LEGACY_ATTACHMENT_PATH_PATTERN = /^\/([^/]+\/[^/]+)\/assets\/\d+\/[\w-]+$/u
const REPOSITORY_FILE_PATTERN = /^\/([^/]+)\/([^/]+)\/(?:raw|blob)\/(.*[^/])$/u
export const GITHUB_REPOSITORY_PATTERN = /^[\w.-]{1,39}\/[\w.-]{1,100}$/u

export function githubMediaFetchUrl(source: string): string | null {
  let url: URL
  try {
    url = new URL(source)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  if (host === RAW_HOST || host === LFS_HOST) return `https://${host}${url.pathname}${url.search}`
  if (host !== 'github.com' && host !== 'www.github.com') return null
  if (ATTACHMENT_PATH_PATTERN.test(url.pathname) || LEGACY_ATTACHMENT_PATH_PATTERN.test(url.pathname)) {
    return `https://github.com${url.pathname}`
  }
  const repositoryFile = REPOSITORY_FILE_PATTERN.exec(url.pathname)
  return repositoryFile ? `https://${RAW_HOST}/${repositoryFile[1]}/${repositoryFile[2]}/${repositoryFile[3]}` : null
}

export function githubMediaRepository(repo: RepoRef): string | undefined {
  return repo.host === 'github.com' ? `${repo.owner}/${repo.repo}` : undefined
}

export function githubRepositoryOfUrl(url: string): string | undefined {
  return /^https:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/\d+/iu.exec(url)?.[1]
}

export function githubUploadRepository(fetchUrl: string, repository?: string): string | null {
  const url = new URL(fetchUrl)
  if (url.hostname !== 'github.com') return null
  const named = LEGACY_ATTACHMENT_PATH_PATTERN.exec(url.pathname)?.[1]
  const chosen = named ?? (ATTACHMENT_PATH_PATTERN.test(url.pathname) ? repository : undefined)
  return chosen !== undefined && GITHUB_REPOSITORY_PATTERN.test(chosen) ? chosen : null
}

export function githubMediaFileName(fetchUrl: string): string {
  const segment = new URL(fetchUrl).pathname.split('/').pop() ?? ''
  let decoded: string
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    decoded = segment
  }
  const name = decoded.replace(/[\p{Cc}\\/]/gu, '')
  return name.length > 0 ? name : 'github-media'
}
