import type { CloneProtocol } from '@solus/contracts/types'

export type CloneIntent =
  | { kind: 'empty' }
  | { kind: 'owner-repo'; owner: string; repo: string; cloneUrl: string; repoName: string }
  | { kind: 'clone-url'; cloneUrl: string; repoName: string; protocol: CloneProtocol }
  | { kind: 'search'; query: string }

const OWNER_REPO_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/
const SCP_LIKE_RE = /^([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+):([A-Za-z0-9._~/-]+?)(?:\.git)?$/

function withGitSuffix(repoPath: string): string {
  return repoPath.endsWith('.git') ? repoPath : `${repoPath}.git`
}

export function repoNameFromPath(repoPath: string): string {
  const last = repoPath.replace(/\.git$/i, '').split('/').filter(Boolean).pop()
  return last || 'project'
}

export function classifyCloneInput(raw: string): CloneIntent {
  const value = raw.trim()
  if (!value) return { kind: 'empty' }

  const scp = SCP_LIKE_RE.exec(value)
  if (scp && scp[3].includes('/')) {
    const cloneUrl = `${scp[1]}@${scp[2]}:${withGitSuffix(scp[3])}`
    return { kind: 'clone-url', cloneUrl, repoName: repoNameFromPath(scp[3]), protocol: 'ssh' }
  }

  if (/^(https|ssh):\/\//.test(value)) {
    try {
      const url = new URL(value)
      const repoPath = url.pathname.replace(/^\/+/, '').replace(/\/+$/, '')
      if (repoPath.includes('/')) {
        const protocol: CloneProtocol = url.protocol === 'ssh:' ? 'ssh' : 'https'
        const cloneUrl = `${url.protocol}//${url.host}/${withGitSuffix(repoPath)}`
        return { kind: 'clone-url', cloneUrl, repoName: repoNameFromPath(repoPath), protocol }
      }
    } catch {
    }
  }

  const ownerRepo = OWNER_REPO_RE.exec(value)
  if (ownerRepo && ownerRepo[1] !== '.' && ownerRepo[1] !== '..') {
    const [, owner, repo] = ownerRepo
    return {
      kind: 'owner-repo',
      owner,
      repo: repo.replace(/\.git$/i, ''),
      cloneUrl: `https://github.com/${owner}/${withGitSuffix(repo)}`,
      repoName: repoNameFromPath(repo),
    }
  }

  return { kind: 'search', query: value }
}

export function cloneUrlForProtocol(cloneUrl: string, protocol: CloneProtocol): string {
  const scp = SCP_LIKE_RE.exec(cloneUrl)
  if (scp) {
    const repoPath = withGitSuffix(scp[3])
    return protocol === 'ssh' ? `${scp[1]}@${scp[2]}:${repoPath}` : `https://${scp[2]}/${repoPath}`
  }
  try {
    const url = new URL(cloneUrl)
    const repoPath = withGitSuffix(url.pathname.replace(/^\/+/, '').replace(/\/+$/, ''))
    return protocol === 'ssh' ? `git@${url.host}:${repoPath}` : `https://${url.host}/${repoPath}`
  } catch {
    return cloneUrl
  }
}

export function cloneProtocolFor(intent: CloneIntent, chosen: CloneProtocol | null): CloneProtocol {
  if (chosen) return chosen
  return intent.kind === 'clone-url' ? intent.protocol : 'https'
}

export function cloneUrlForIntent(intent: CloneIntent, protocol: CloneProtocol): string | null {
  if (intent.kind === 'owner-repo' || intent.kind === 'clone-url') {
    return cloneUrlForProtocol(intent.cloneUrl, protocol)
  }
  return null
}

export function matchesRepoQuery(fullName: string, query: string): boolean {
  const haystack = fullName.toLowerCase()
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  let cursor = 0
  for (const char of needle) {
    cursor = haystack.indexOf(char, cursor)
    if (cursor === -1) return false
    cursor++
  }
  return true
}
