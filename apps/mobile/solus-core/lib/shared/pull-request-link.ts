import type { FolderEntry } from '@solus/contracts/types'

export interface PullRequestLink {
  readonly host: string
  readonly repository: string
  readonly number: number
}

const PULL_REQUEST_PATH = /^\/([^/]+\/[^/]+)\/pull\/(\d+)(?:\/|$)/u

export function parsePullRequestLink(value: string): PullRequestLink | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const match = PULL_REQUEST_PATH.exec(url.pathname)
  const number = Number(match?.[2])
  if (!match?.[1] || !Number.isSafeInteger(number) || number <= 0) return null
  return { host: url.hostname.toLowerCase(), repository: match[1].toLowerCase(), number }
}

export function pullRequestLinkFolder<Folder extends Pick<FolderEntry, 'path' | 'repositoryKey'>>(
  link: PullRequestLink,
  folders: readonly Folder[],
  preferredPath: string,
): Folder | null {
  const key = `${link.host}/${link.repository}`
  const matches = folders.filter((folder) => folder.repositoryKey === key)
  return matches.find((folder) => folder.path === preferredPath) ?? matches[0] ?? null
}
