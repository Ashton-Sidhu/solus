import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { DispatchHistoryRoot } from '@solus/contracts/types'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import { runAsync } from '../git/exec'
import { listProjectWorktrees } from '../git/worktree-manager'
import { machineKind } from '../host/machine-kind'
import type { Principal } from '../admission/principal'

const SAFE_PATH_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function normalizeDispatchRepoKey(repoKey: string): string {
  const parts = repoKey
    .trim()
    .replace(/\.git$/i, '')
    .split('/')
    .filter(Boolean)
  if (parts.length < 3) throw new Error('The repository key must name a host, owner, and repository.')
  for (const part of parts) {
    if (!SAFE_PATH_SEGMENT.test(part) || part.includes('..')) {
      throw new Error('The repository key cannot be used as a dispatch checkout path.')
    }
  }
  return parts.join('/').toLowerCase()
}

export function dispatchCheckoutOwnerKey(principal: Principal, deviceId: string): string {
  return machineKind() === 'cloud' && principal.kind === 'org-member' ? principal.userId : deviceId
}

async function originRepoKeyOf(path: string): Promise<string | null> {
  try {
    const url = await runAsync('git', ['-C', path, 'config', '--get', 'remote.origin.url'], path)
    return url ? repositoryKeyFromRemoteUrl(url)?.toLowerCase() ?? null : null
  } catch {
    return null
  }
}

const MAX_NAME_SUFFIX = 50

function candidateNames(repoKey: string): string[] {
  const name = repoKey.split('/').at(-1)!
  return [name, ...Array.from({ length: MAX_NAME_SUFFIX - 1 }, (_, index) => `${name}-${index + 2}`)]
}

function entriesByLowerName(projectsRoot: string): Map<string, string> {
  try {
    return new Map(readdirSync(projectsRoot).map((name) => [name.toLowerCase(), name]))
  } catch {
    return new Map()
  }
}

export async function existingDispatchCheckout(projectsRoot: string, repoKey: string): Promise<string | null> {
  const key = normalizeDispatchRepoKey(repoKey)
  const entries = entriesByLowerName(projectsRoot)
  for (const name of candidateNames(key)) {
    const entry = entries.get(name)
    if (!entry) return null
    const path = join(projectsRoot, entry)
    if (await originRepoKeyOf(path) === key) return path
  }
  return null
}

export async function dispatchCheckoutPath(projectsRoot: string, repoKey: string): Promise<string> {
  const existing = await existingDispatchCheckout(projectsRoot, repoKey)
  if (existing) return existing
  const entries = entriesByLowerName(projectsRoot)
  const freeName = candidateNames(normalizeDispatchRepoKey(repoKey)).find((name) => !entries.has(name))
  const free = freeName ? join(projectsRoot, freeName) : null
  if (!free) throw new Error(`Every folder name for ${repoKey} in ${projectsRoot} is taken.`)
  return free
}

export const DISPATCH_CLONE_CONFIG_KEY = 'solus.dispatchClone'
export const DELEGATION_OWNER_CONFIG_KEY = 'solus.delegationOwner'

export async function isDispatchClone(cwd: string): Promise<boolean> {
  return await runAsync('git', ['-C', cwd, 'config', '--get', DISPATCH_CLONE_CONFIG_KEY], cwd).catch(() => '') === 'true'
}

export async function dispatchCheckoutOwnerKeyOf(cwd: string): Promise<string | null> {
  if (!existsSync(cwd)) return null
  const ownerKey = await runAsync('git', ['-C', cwd, 'config', '--get', DELEGATION_OWNER_CONFIG_KEY], cwd).catch(() => '')
  return ownerKey && SAFE_PATH_SEGMENT.test(ownerKey) ? ownerKey : null
}

export async function resolveDispatchWorktree(
  checkoutPath: string,
  worktreePath?: string,
): Promise<string> {
  if (!worktreePath) return checkoutPath
  let selectedPath: string
  try {
    selectedPath = realpathSync(worktreePath)
  } catch {
    throw new Error('The selected worktree is not part of this dispatch checkout.')
  }
  const basePath = realpathSync(checkoutPath)
  const worktree = (await listProjectWorktrees(checkoutPath)).find((entry) => {
    try {
      const entryPath = realpathSync(entry.path)
      return entryPath !== basePath && entryPath === selectedPath
    } catch {
      return false
    }
  })
  if (!worktree) throw new Error('The selected worktree is not part of this dispatch checkout.')
  return worktree.path
}

export async function resolveDispatchHistoryRoots(projectsRoot: string, repoKeys: string[]): Promise<DispatchHistoryRoot[]> {
  const roots: DispatchHistoryRoot[] = []
  for (const repoKey of new Set(repoKeys.map(normalizeDispatchRepoKey))) {
    const path = await existingDispatchCheckout(projectsRoot, repoKey)
    if (path) roots.push({ repoKey, path })
  }
  return roots
}
