import { lstat } from 'fs/promises'
import { basename, join, relative, resolve, sep } from 'path'
import { createLogger } from '../logger'
import { realPathOf } from '../paths'
import { resolveHomePath } from '../platform/paths'
import { runBounded } from '../lib/concurrency'
import { resolveRepoRoot } from './git-helpers'
import { turnActivity } from './turn-activity'
import {
  SESSION_CHANGE_SUMMARY_FILES,
  type ChangeCounts,
  type DigestTurnChanges,
  type SessionChangeSummary,
  type SessionRepositoryChanges,
} from '@solus/contracts/session-digest'
import type { ChangedFileStat } from '@solus/contracts/git-types'
import { beginFolderTurn, endFolderTurn } from './folder-turn-snapshots'
import { getDiffStats, getSessionBaseSha, initSessionBase, prepareTurnSnapshot, sessionBaseCommit, snapshotTurn, type SnapshotOpts } from './session-snapshots'

const log = createLogger('TurnCheckpoints', 'turn-checkpoints.ts')


export interface CheckpointFolder {
  path: string
  repositoryPath: string
  name: string
}

export interface CheckpointTarget {
  sessionId: string
  workTree: string
  folders?: () => readonly CheckpointFolder[]
}

export interface TurnCheckpointed {
  sessionId: string
  changes: SessionChangeSummary
  turn: DigestTurnChanges & { endedAt: number }
}

export const FOLDER_START_BUDGET_MS = 2_000
const FOLDER_CONCURRENCY = 4
const SUMMARY_CACHE_SIZE = 256

interface OpenTurn {
  startedAt: number
  started: Set<string>
}

interface FolderRepository {
  folder: CheckpointFolder
  workTree: string
  repoRoot: string
  key: string
}

const openTurns = new Map<string, OpenTurn>()
const leftAloneSummaries = new Map<string, { head: string; files: ChangedFileStat[] }>()

const checkpointListeners = new Set<(checkpoint: TurnCheckpointed) => void>()

export function onTurnCheckpointed(listener: (checkpoint: TurnCheckpointed) => void): () => void {
  checkpointListeners.add(listener)
  return () => checkpointListeners.delete(listener)
}

export async function beginTurnCheckpoint(target: CheckpointTarget): Promise<void> {
  const turn: OpenTurn = { startedAt: Date.now(), started: new Set() }
  openTurns.set(target.sessionId, turn)
  const workTree = resolveHomePath(target.workTree)
  let repoRoot: string | null = null
  try {
    turnActivity.turnStarted(target.sessionId, workTree)
    repoRoot = await resolveRepoRoot(workTree)
  } catch (error) {
    log.warn('turn_checkpoint_begin_failed', { sessionId: target.sessionId, error: error instanceof Error ? error.message : String(error) })
  }
  await Promise.all([
    repoRoot ? beginWorkingDirectory(target.sessionId, workTree, repoRoot) : null,
    beginFolders(target, turn, repoRoot),
  ])
}

async function beginWorkingDirectory(sessionId: string, workTree: string, repoRoot: string): Promise<void> {
  try {
    await initSessionBase(repoRoot, sessionId, await sessionBaseCommit(workTree, repoRoot), workTree)
    await prepareTurnSnapshot(workTree, repoRoot, sessionId)
  } catch (error) {
    log.warn('turn_checkpoint_begin_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
  }
}

async function beginFolders(target: CheckpointTarget, turn: OpenTurn, workingRepoRoot: string | null): Promise<void> {
  const folders = foldersOf(target)
  if (folders.length === 0) return
  const { sessionId } = target
  const budget = new AbortController()
  let late: ReturnType<typeof setTimeout> | undefined
  const budgetEnded = new Promise<void>((done) => {
    late = setTimeout(() => {
      budget.abort()
      done()
    }, FOLDER_START_BUDGET_MS)
  })
  const startAll = async (): Promise<void> => {
    const repositories = await folderRepositories(folders, workingRepoRoot ? await realPathOf(workingRepoRoot) : null)
    await runBounded(repositories.map((repository) => async () => {
      if (budget.signal.aborted) return
      try {
        turnActivity.turnStarted(sessionId, repository.workTree)
        if (await beginFolderTurn(repository.workTree, repository.repoRoot, sessionId, budget.signal)) turn.started.add(repository.key)
      } catch (error) {
        if (!budget.signal.aborted) log.warn('turn_checkpoint_folder_begin_failed', { sessionId, cwd: repository.workTree, error: error instanceof Error ? error.message : String(error) })
      }
    }), FOLDER_CONCURRENCY)
  }
  const starts = startAll().catch((error) => log.warn('turn_checkpoint_begin_failed', { sessionId, error: error instanceof Error ? error.message : String(error) }))
  await Promise.race([starts, budgetEnded])
  clearTimeout(late)
  if (budget.signal.aborted) log.info('turn_checkpoint_folder_budget_ended', { sessionId, folders: folders.length, started: turn.started.size })
}

export async function endTurnCheckpoint(target: CheckpointTarget, facts: SnapshotOpts): Promise<string[] | null> {
  const { sessionId } = target
  const turn = openTurns.get(sessionId)
  openTurns.delete(sessionId)
  const workTree = resolveHomePath(target.workTree)
  const ended: RepositoryTurn[] = []
  let sessionChangedFiles: string[] | null = null
  let workingRepoRoot: string | null = null
  try {
    workingRepoRoot = await resolveRepoRoot(workTree)
    if (workingRepoRoot) {
      const result = await snapshotTurn(workTree, workingRepoRoot, sessionId, facts)
      sessionChangedFiles = result?.sessionChangedFiles ?? null
      ended.push({
        repositoryPath: workingRepoRoot, name: basename(workingRepoRoot), prefix: '',
        workTree, repoRoot: workingRepoRoot, key: await realPathOf(workingRepoRoot), turn: result?.snapshot ?? null, leftAloneAt: null,
      })
    }
  } catch (error) {
    log.warn('turn_checkpoint_end_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
  } finally {
    turnActivity.turnEnded(sessionId, workTree)
  }
  if (turn) ended.push(...await endFolders(target, turn, workTree, ended[0]?.key ?? null, facts))
  turnActivity.sessionTurnsEnded(sessionId)
  if (checkpointListeners.size > 0 && ended.some((repository) => repository.turn)) void announceCheckpoint(sessionId, ended)
  return sessionChangedFiles
}

interface RepositoryTurn {
  repositoryPath: string
  name: string
  prefix: string
  workTree: string
  repoRoot: string
  key: string
  turn: (ChangeCounts & { timestamp: number }) | null
  leftAloneAt: string | null
}

async function endFolders(target: CheckpointTarget, turn: OpenTurn, workingDirectory: string, workingKey: string | null, facts: SnapshotOpts): Promise<RepositoryTurn[]> {
  const { sessionId } = target
  const repositories = await folderRepositories(foldersOf(target), workingKey)
  const ended = await runBounded(repositories.map((repository) => async (): Promise<RepositoryTurn | null> => {
    const { folder } = repository
    try {
      const { result, leftAloneAt } = await endFolderTurn(repository.workTree, repository.repoRoot, sessionId, turn.started.has(repository.key), turn.startedAt, facts)
      return {
        repositoryPath: folder.repositoryPath, name: folder.name, prefix: toPosix(relative(resolve(workingDirectory), repository.workTree)),
        workTree: repository.workTree, repoRoot: repository.repoRoot, key: repository.key, turn: result?.snapshot ?? null, leftAloneAt,
      }
    } catch (error) {
      log.warn('turn_checkpoint_folder_end_failed', { sessionId, cwd: folder.path, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }), FOLDER_CONCURRENCY)
  return ended.filter((repository) => repository !== null)
}

async function announceCheckpoint(sessionId: string, ended: RepositoryTurn[]): Promise<void> {
  try {
    const repositories: SessionRepositoryChanges[] = []
    const listed: ChangedFileStat[] = []
    for (const repository of ended) {
      const files = await sessionFilesIn(sessionId, repository)
      if (files.length === 0) continue
      const changes = { repositoryPath: repository.repositoryPath, name: repository.name, ...totalsOf(files) }
      repositories.push(changes)
      const { prefix } = repository
      listed.push(...(prefix ? changes.files.map((file) => ({ ...file, path: `${prefix}/${file.path}` })) : changes.files))
    }
    const turns = ended.flatMap((repository) => repository.turn ? [{ repository, turn: repository.turn }] : [])
    const changedInTurn = turns.filter(({ turn }) => turn.filesChanged > 0)
    const turn: TurnCheckpointed['turn'] = { ...sumOf(turns.map((each) => each.turn)), endedAt: Math.max(...turns.map((each) => each.turn.timestamp)) }
    if (changedInTurn.length > 1) {
      turn.repositories = changedInTurn.map((each) => ({
        repositoryPath: each.repository.repositoryPath, name: each.repository.name,
        filesChanged: each.turn.filesChanged, additions: each.turn.additions, deletions: each.turn.deletions,
      }))
    }
    const checkpoint: TurnCheckpointed = { sessionId, changes: sessionSummary(repositories, listed), turn }
    for (const listener of checkpointListeners) listener(checkpoint)
  } catch (error) {
    log.warn('turn_checkpoint_summary_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
  }
}

async function sessionFilesIn(sessionId: string, repository: RepositoryTurn): Promise<ChangedFileStat[]> {
  const cacheKey = `${sessionId}\0${repository.key}`
  if (!getSessionBaseSha(repository.repoRoot, sessionId)) return []
  if (!repository.leftAloneAt) {
    leftAloneSummaries.delete(cacheKey)
    return getDiffStats(repository.workTree, repository.repoRoot, { kind: 'session' }, sessionId)
  }
  const known = leftAloneSummaries.get(cacheKey)
  if (known?.head === repository.leftAloneAt) return known.files
  const files = await getDiffStats(repository.workTree, repository.repoRoot, { kind: 'session' }, sessionId)
  leftAloneSummaries.delete(cacheKey)
  leftAloneSummaries.set(cacheKey, { head: repository.leftAloneAt, files })
  if (leftAloneSummaries.size > SUMMARY_CACHE_SIZE) leftAloneSummaries.delete(leftAloneSummaries.keys().next().value!)
  return files
}

function totalsOf(files: ChangedFileStat[]): Pick<SessionRepositoryChanges, 'files' | 'filesChanged' | 'additions' | 'deletions'> {
  const largestFirst = [...files].sort(bySize)
  return {
    files: largestFirst.slice(0, SESSION_CHANGE_SUMMARY_FILES),
    filesChanged: files.length,
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
  }
}

function sessionSummary(repositories: SessionRepositoryChanges[], listed: ChangedFileStat[]): SessionChangeSummary {
  const summary: SessionChangeSummary = { files: listed.sort(bySize).slice(0, SESSION_CHANGE_SUMMARY_FILES), ...sumOf(repositories) }
  if (repositories.length > 1) summary.repositories = repositories
  return summary
}

function sumOf(counts: ChangeCounts[]): ChangeCounts {
  return {
    filesChanged: counts.reduce((total, each) => total + each.filesChanged, 0),
    additions: counts.reduce((total, each) => total + each.additions, 0),
    deletions: counts.reduce((total, each) => total + each.deletions, 0),
  }
}

function bySize(a: ChangedFileStat, b: ChangedFileStat): number {
  return (b.additions + b.deletions) - (a.additions + a.deletions)
}

function foldersOf(target: CheckpointTarget): readonly CheckpointFolder[] {
  try {
    return target.folders?.() ?? []
  } catch (error) {
    log.warn('turn_checkpoint_folders_failed', { sessionId: target.sessionId, error: error instanceof Error ? error.message : String(error) })
    return []
  }
}

async function folderRepositories(folders: readonly CheckpointFolder[], workingKey: string | null): Promise<FolderRepository[]> {
  const resolved = await runBounded(folders.map((folder) => () => repositoryOf(folder).catch(() => null)), FOLDER_CONCURRENCY)
  const seen = new Set(workingKey ? [workingKey] : [])
  return resolved.filter((repository): repository is FolderRepository => {
    if (!repository || seen.has(repository.key)) return false
    seen.add(repository.key)
    return true
  })
}

async function repositoryOf(folder: CheckpointFolder): Promise<FolderRepository | null> {
  const workTree = resolve(resolveHomePath(folder.path))
  const hasOwnGitDirectory = (await lstat(join(workTree, '.git')).catch(() => null))?.isDirectory() === true
  const repoRoot = hasOwnGitDirectory ? workTree : await resolveRepoRoot(workTree)
  return repoRoot ? { folder, workTree, repoRoot, key: await realPathOf(repoRoot) } : null
}

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/')
}
