import { realpath, stat } from 'fs/promises'
import path from 'path'
import { taskFolderRootOf } from '@solus/contracts/projects'
import {
  managedWorktreeState,
  worktreeProjectRoot,
  type ManagedWorktree,
  type ManagedWorktreeGroup,
  type ManagedWorktreeRemoveResult,
  type ManagedWorktreeSize,
} from '@solus/contracts/types'
import { runBounded, runOneAtATime } from '../lib/concurrency'
import { createLogger } from '../logger'
import { isInsideRoot } from '../paths'
import { runAsync } from './exec'
import { reclaimRebuildableFolders } from './rebuildable-folders'
import type { TaskFolderRecord } from './task-folder-store'
import { checkoutsOf, removeTaskFolder, type Checkout } from './task-folders'
import { getDefaultBranchLocal, parseWorktreeList, type ListedWorktree } from './worktree-manager'
import { eligibleCleanupHead, hasTaskFolderFiles, sameCleanupHead } from './worktree-cleanup'

const log = createLogger('main', 'managed-worktrees')

const GIT_READS = 6
const SIZE_READS = 2
const SIZE_TIMEOUT_MS = 120_000
export const WORKTREE_CLEANUP_INTERVAL_MS = 15 * 60_000
export const WORKTREE_CLEANUP_GRACE_MS = 24 * 60 * 60_000

type WorktreeSessions = ManagedWorktree['sessions']

export interface ManagedWorktreeHost {
  boundDirectories(): Iterable<[sessionId: string, directory: string]>
  isSessionBusy(sessionId: string): boolean
  sessionTitles(sessionIds: string[]): Promise<Map<string, string>>
  taskFolders(): TaskFolderRecord[]
  projectName(projectId: string): Promise<string | null>
}

function isManaged(worktreePath: string): boolean {
  return worktreeProjectRoot(worktreePath) !== worktreePath
}

function taskFolderAt(folder: string, host: ManagedWorktreeHost): TaskFolderRecord | null {
  if (taskFolderRootOf(folder) !== folder) return null
  return host.taskFolders().find((record) => path.resolve(record.root) === folder) ?? null
}

async function managedWorktreesOf(projectPath: string): Promise<ListedWorktree[]> {
  const output = await runAsync('git', ['worktree', 'list', '--porcelain'], projectPath).catch(() => '')
  return parseWorktreeList(projectPath, output).filter((entry) => !entry.isBare && isManaged(entry.path))
}

async function realpathOrNull(directory: string): Promise<string | null> {
  return realpath(directory).catch(() => null)
}

async function sessionsIn(folder: string, host: ManagedWorktreeHost): Promise<WorktreeSessions> {
  const real = await realpathOrNull(folder)
  if (!real) return []
  const sessionIds: string[] = []
  for (const [sessionId, bound] of host.boundDirectories()) {
    const boundReal = await realpathOrNull(bound)
    if (boundReal && (boundReal === real || boundReal.startsWith(real + path.sep))) sessionIds.push(sessionId)
  }
  if (!sessionIds.length) return []
  const titles = await host.sessionTitles(sessionIds)
  return sessionIds.map((sessionId) => ({ sessionId, title: titles.get(sessionId) ?? 'Untitled session', isBusy: host.isSessionBusy(sessionId) }))
}

type UnsavedWork = Pick<ManagedWorktree, 'hasUncommittedWork' | 'isStatusUnknown' | 'hasUnmergedCommits'>

async function defaultBaseRef(repositoryPath: string): Promise<string | null> {
  const branch = await getDefaultBranchLocal(repositoryPath)
  for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    if (await runAsync('git', ['rev-parse', '--verify', '--quiet', ref], repositoryPath).then(() => true, () => false)) return ref
  }
  return null
}

async function hasUnmergedCommits(worktreePath: string, repositoryPath: string, branch: string | null): Promise<boolean> {
  const base = await defaultBaseRef(repositoryPath)
  if (base) {
    const cherry = await runAsync('git', ['cherry', base, 'HEAD'], worktreePath).catch(() => null)
    if (cherry !== null && !cherry.split('\n').some((line) => line.startsWith('+'))) return false
  }
  if (!branch) return true
  const ahead = await runAsync('git', ['rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`], worktreePath).catch(() => null)
  return ahead === null || Number(ahead) > 0
}

async function unsavedWorkOf(checkout: Checkout): Promise<UnsavedWork> {
  if (!(await stat(checkout.worktreePath).catch(() => null))?.isDirectory()) return { hasUncommittedWork: false, hasUnmergedCommits: false }
  const status = await runAsync('git', ['status', '--porcelain'], checkout.worktreePath).catch((error) => {
    log.warn('managed_worktree_status_failed', { worktreePath: checkout.worktreePath, error: error instanceof Error ? error.message : String(error) })
    return null
  })
  const branch = await runAsync('git', ['branch', '--show-current'], checkout.worktreePath).catch(() => '')
  return {
    hasUncommittedWork: status !== '',
    ...status === null && { isStatusUnknown: true },
    hasUnmergedCommits: await hasUnmergedCommits(checkout.worktreePath, checkout.repositoryPath, branch || null),
  }
}

async function unsavedWorkOfAll(checkouts: readonly Checkout[]): Promise<UnsavedWork> {
  const each = await Promise.all(checkouts.map(unsavedWorkOf))
  return {
    hasUncommittedWork: each.some((work) => work.hasUncommittedWork),
    ...each.some((work) => work.isStatusUnknown) && { isStatusUnknown: true },
    hasUnmergedCommits: each.some((work) => work.hasUnmergedCommits),
  }
}

async function newestChange(folders: readonly string[]): Promise<number | undefined> {
  const times = await Promise.all(folders.map((folder) => stat(folder).then((info) => info.mtimeMs, () => 0)))
  const newest = Math.max(0, ...times)
  return newest > 0 ? newest : undefined
}

function projectGroup(projectPath: string): ManagedWorktreeGroup {
  return { key: `project:${projectPath}`, name: path.basename(projectPath), detail: projectPath }
}

async function listedWorktree(entry: ListedWorktree, host: ManagedWorktreeHost): Promise<ManagedWorktree | null> {
  if (!(await stat(entry.path).catch(() => null))?.isDirectory()) return null
  const projectPath = worktreeProjectRoot(entry.path)
  const sessions = await sessionsIn(entry.path, host)
  return {
    path: entry.path,
    kind: 'worktree',
    group: projectGroup(projectPath),
    title: entry.branch ?? path.basename(entry.path),
    branch: entry.branch,
    lastModified: await newestChange([entry.path]),
    ...await unsavedWorkOf({ repositoryPath: projectPath, worktreePath: entry.path }),
    sessionId: sessions[0]?.sessionId ?? null,
    sessions,
  }
}

async function listedTaskFolder(record: TaskFolderRecord, host: ManagedWorktreeHost, titles: Map<string, string>): Promise<ManagedWorktree | null> {
  if (!(await stat(record.root).catch(() => null))?.isDirectory()) return null
  const checkouts = checkoutsOf(record)
  const projectName = record.projectId ? await host.projectName(record.projectId) : null
  const repositoryNames = checkouts.map((checkout) => path.basename(checkout.repositoryPath))
  return {
    path: record.root,
    kind: 'task_folder',
    group: projectName && record.projectId
      ? { key: `project:${record.projectId}`, name: projectName, detail: repositoryNames.join(' + ') }
      : projectGroup(record.primaryRepositoryPath),
    title: (record.sessionId && titles.get(record.sessionId)) || record.branch,
    branch: record.branch,
    lastModified: await newestChange(checkouts.map((checkout) => checkout.worktreePath)),
    ...await unsavedWorkOfAll(checkouts),
    sessionId: record.sessionId,
    sessions: await sessionsIn(record.root, host),
  }
}

export async function listManagedWorktrees(projectPaths: readonly string[], host: ManagedWorktreeHost): Promise<ManagedWorktree[]> {
  const seen = new Set<string>()
  const listed = (await Promise.all(projectPaths.map(managedWorktreesOf))).flat()
    .filter((entry) => !seen.has(entry.path) && seen.add(entry.path))
  const taskFolders = host.taskFolders()
  const titles = await host.sessionTitles(taskFolders.flatMap((record) => (record.sessionId ? [record.sessionId] : [])))
  const reads = [
    ...listed.map((entry) => () => listedWorktree(entry, host)),
    ...taskFolders.map((record) => () => listedTaskFolder(record, host, titles)),
  ]
  return (await runBounded(reads, GIT_READS))
    .filter((worktree): worktree is ManagedWorktree => worktree !== null)
    .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0))
}

export async function removeManagedWorktree(folder: string, options: { force: boolean }, host: ManagedWorktreeHost): Promise<ManagedWorktreeRemoveResult> {
  const target = path.resolve(folder)
  const taskFolder = taskFolderAt(target, host)
  if (taskFolder) return removeTaskFolderOf(taskFolder, options, host)
  if (!isManaged(target)) return { status: 'failed', error: `${target} is not a worktree that Solus made.` }
  return runOneAtATime(`managed-worktree:${target}`, () => removeSingleWorktree(target, options, host))
}

async function removeSingleWorktree(target: string, options: { force: boolean }, host: ManagedWorktreeHost): Promise<ManagedWorktreeRemoveResult> {
  const projectPath = worktreeProjectRoot(target)
  const entry = (await managedWorktreesOf(projectPath)).find((each) => each.path === target)
  if (!entry) return { status: 'failed', error: `${projectPath} has no worktree at ${target}.` }

  const sessions = await sessionsIn(target, host)
  if (sessions.some((session) => session.isBusy)) return { status: 'in_use', sessions }
  const exists = (await stat(target).catch(() => null))?.isDirectory() === true
  if (exists && !options.force) {
    const work = await unsavedWorkOf({ repositoryPath: projectPath, worktreePath: target })
    if (managedWorktreeState({ sessions, ...work }) === 'unsaved') return { status: 'unsaved', ...work }
  }

  try {
    if (exists) await runAsync('git', ['worktree', 'remove', '--force', target], projectPath)
    else await runAsync('git', ['worktree', 'prune'], projectPath)
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
  log.info('managed_worktree_removed', { worktreePath: target, forced: options.force })

  const branch = entry.branch
  if (!branch || branch === await getDefaultBranchLocal(projectPath)) return { status: 'removed' }
  try {
    await runAsync('git', ['branch', '-D', branch], projectPath)
    return { status: 'removed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log.warn('managed_worktree_branch_kept', { worktreePath: target, error: message })
    return { status: 'removed', branchError: message }
  }
}

export interface ManagedWorktreeCleanup {
  enabled(): boolean
  projectPaths(): Promise<string[]>
  taskFolders(): TaskFolderRecord[]
  isProtected(folder: string, ownerSessionId: string | null): boolean | Promise<boolean>
  noteReclaimed(folder: string, names: string[]): Promise<void>
}

export async function sweepManagedWorktrees(host: ManagedWorktreeCleanup, now = Date.now()): Promise<void> {
  if (!host.enabled()) return
  const olderThan = now - WORKTREE_CLEANUP_GRACE_MS
  const mayRemove = async (folder: string, owner: string | null) => host.enabled() && !await host.isProtected(folder, owner) && host.enabled()
  const folders = new Set<string>()
  const attempt = async (folder: string, cleanup: () => Promise<boolean>) => {
    try {
      if (await cleanup()) log.info('managed_worktree_auto_removed', { worktreePath: folder })
    } catch (error) {
      log.warn('managed_worktree_auto_remove_failed', { worktreePath: folder, error: String(error) })
    }
  }
  const reclaim = async (checkout: Checkout, mayReclaim: () => Promise<boolean>): Promise<string[]> => {
    const { worktreePath } = checkout
    try {
      const reclaimed = await reclaimRebuildableFolders(worktreePath, mayReclaim, now)
      if (!reclaimed) return []
      log.info('managed_worktree_space_reclaimed', { worktreePath, ...reclaimed })
      return reclaimed.names
    } catch (error) {
      log.warn('managed_worktree_reclaim_failed', { worktreePath, error: String(error) })
      return []
    }
  }
  const records = host.taskFolders()
  const grouped = new Set(records.flatMap((record) => checkoutsOf(record).map((checkout) => path.resolve(checkout.worktreePath))))
  for (const repository of await host.projectPaths()) {
    if (!host.enabled()) return
    for (const entry of await managedWorktreesOf(repository)) {
      if (grouped.has(entry.path) || folders.has(entry.path)) continue
      folders.add(entry.path)
      await attempt(entry.path, () => runOneAtATime(`managed-worktree:${entry.path}`, async () => {
        if (!await mayRemove(entry.path, null)) return false
        const checkout = { worktreePath: entry.path, repositoryPath: worktreeProjectRoot(entry.path) }
        const head = await eligibleCleanupHead(checkout, olderThan, false)
        if (!head) return false
        const mayStillRemove = async () => sameCleanupHead(head, await eligibleCleanupHead(checkout, olderThan, false)) && await mayRemove(entry.path, null)
        if (head.hasLocalFiles) {
          const names = await reclaim(checkout, mayStillRemove)
          if (names.length) await host.noteReclaimed(entry.path, names)
          return false
        }
        if (!await mayStillRemove()) return false
        await runAsync('git', ['worktree', 'remove', entry.path], checkout.repositoryPath)
        return true
      }))
    }
  }
  for (const record of records) {
    if (!host.enabled()) return
    if (!record.sessionId || record.createdAt >= olderThan || !await mayRemove(record.root, record.sessionId)) continue
    await attempt(record.root, async () => {
      if (!(await stat(record.root).catch(() => null))?.isDirectory()) return false
      const checkouts = checkoutsOf(record)
      const paths = new Set(checkouts.map((checkout) => path.resolve(checkout.worktreePath)))
      if (!paths.size || [...paths].some((folder) => !isInsideRoot(record.root, folder))) return false
      const read = (checkout: Checkout) => eligibleCleanupHead(checkout, olderThan, record.primaryIsWorktree && checkout.worktreePath !== record.primaryPath)
      const expected = new Map<string, NonNullable<Awaited<ReturnType<typeof read>>>>()
      for (const checkout of checkouts) {
        const head = await read(checkout).catch((error) => {
          log.warn('managed_worktree_auto_remove_failed', { worktreePath: checkout.worktreePath, error: String(error) })
          return null
        })
        if (head?.branch === record.branch) expected.set(checkout.worktreePath, head)
      }
      const unchanged = async (checkout: Checkout) => {
        const head = expected.get(checkout.worktreePath)
        return !!head && sameCleanupHead(head, await read(checkout))
      }
      const names = new Set<string>()
      for (const checkout of checkouts) {
        if (!expected.get(checkout.worktreePath)?.hasLocalFiles) continue
        const reclaimed = await reclaim(checkout, async () => await unchanged(checkout) && await mayRemove(record.root, record.sessionId))
        reclaimed.forEach((name) => names.add(name))
      }
      if (names.size) await host.noteReclaimed(record.root, [...names])
      if (checkouts.some((checkout) => expected.get(checkout.worktreePath)?.hasLocalFiles !== false)) return false
      const removal = await removeTaskFolder(record.root, {
        force: false,
        cleanup: async (current, checkout) => {
          if (JSON.stringify(current) !== JSON.stringify(record) || !await mayRemove(record.root, record.sessionId)) return false
          if (checkout) return await unchanged(checkout) && mayRemove(record.root, record.sessionId)
          const realRoot = await realpath(record.root)
          for (const folder of paths) {
            const realFolder = await realpath(folder)
            if (!isInsideRoot(realRoot, realFolder)) return false
          }
          const linksFrom = record.primaryIsWorktree ? null : { source: record.primaryRepositoryPath, standIn: record.primaryPath }
          if (!paths.has(record.root) && await hasTaskFolderFiles(record.root, paths, linksFrom)) return false
          for (const each of checkouts) if (!await unchanged(each)) return false
          return mayRemove(record.root, record.sessionId)
        },
      })
      if (removal.removed.length && removal.kept.length) {
        log.warn('managed_task_folder_auto_remove_incomplete', { root: record.root, kept: removal.kept })
      }
      return removal.removed.includes(record.root)
    })
  }
}

async function removeTaskFolderOf(record: TaskFolderRecord, options: { force: boolean }, host: ManagedWorktreeHost): Promise<ManagedWorktreeRemoveResult> {
  const sessions = await sessionsIn(record.root, host)
  if (sessions.some((session) => session.isBusy)) return { status: 'in_use', sessions }
  if (!options.force) {
    const work = await unsavedWorkOfAll(checkoutsOf(record))
    if (managedWorktreeState({ sessions, ...work }) === 'unsaved') return { status: 'unsaved', ...work }
  }
  const removal = await removeTaskFolder(record.root, { force: true, deleteBranch: true })
    .catch((error: Error) => ({ removed: [], kept: [{ path: record.root, reason: error.message }] }))
  if (removal.kept.length) return { status: 'failed', error: removal.kept.map((each) => `${each.path} ${each.reason}`).join('\n') }
  log.info('managed_task_folder_removed', { root: record.root, forced: options.force })
  return { status: 'removed' }
}

export async function managedWorktreeSizes(folders: readonly string[], host: ManagedWorktreeHost): Promise<ManagedWorktreeSize[]> {
  return runBounded(folders.map((folder) => async (): Promise<ManagedWorktreeSize> => {
    const target = path.resolve(folder)
    if (!isManaged(target) && !taskFolderAt(target, host)) return { path: folder, bytes: null }
    const output = await runAsync('du', ['-sk', target], path.dirname(target), { timeout: SIZE_TIMEOUT_MS }).catch(() => null)
    const kilobytes = output ? Number.parseInt(output, 10) : Number.NaN
    return { path: folder, bytes: Number.isFinite(kilobytes) ? kilobytes * 1024 : null }
  }), SIZE_READS)
}
