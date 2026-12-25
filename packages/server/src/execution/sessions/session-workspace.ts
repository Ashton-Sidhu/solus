import { randomUUID } from 'node:crypto'
import { realpath, rmdir, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { ActivityKind } from '@solus/contracts/activity'
import { isChat } from '@solus/contracts/chat'
import { isTaskFolderPath } from '@solus/contracts/projects'
import type { SessionWorkspaceRequest, SessionWorkspaceState } from '@solus/contracts/session-workspace'
import { encodePathAsFolder, isSessionBusyStatus, isSolusWorktreePath, type SessionLineageResolution, type SessionRecord } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { recordScopeOf } from '../../admission/principal'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { getSessionRecord, moveSessionRecord } from '../../data/sessions/session-records'
import { getIndexedSession } from '../../db/session-indexer'
import { realPathOf } from '../../paths'
import { resolveProjectRoot } from '../../project-config/project-config'
import { chatFolderFor, projectsRootFor } from '../../workspace'
import type { SessionRuntime } from '../session-runtime'
import { refusalForSolusData } from './attach-target'

async function directoryMissing(path: string): Promise<boolean> {
  try {
    return !(await stat(path)).isDirectory()
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return true
    throw error
  }
}

export async function replacementFolder(folder: string): Promise<{ cwd: string; projectRoot: string }> {
  if (!isAbsolute(folder)) throw new Error('Choose an absolute folder on this host.')
  const cwd = await realpath(folder).catch(() => null)
  if (!cwd || await directoryMissing(cwd)) throw new Error('The selected folder is missing.')
  const projectRoot = await realPathOf(resolveProjectRoot(cwd))
  for (const path of [cwd, projectRoot]) {
    const refusal = await refusalForSolusData(path, path)
    if (refusal) throw new Error(refusal)
    if (isChat(path) || isTaskFolderPath(path) || isSolusWorktreePath(path)) throw new Error('Choose a project folder.')
  }
  return { cwd, projectRoot }
}

function workspaceBusy(rt: SessionRuntime, record: SessionRecord, lineage: SessionLineageResolution): boolean {
  const { sessionId } = record
  const queue = rt.scheduler.requestQueue
  const continuation = rt.continuations?.current(sessionId)
  const starting = rt.admittingTurns.has(sessionId) || rt.launcher.pendingSetupControllers.has(sessionId)
  const queued = !!queue.get(sessionId)?.length || queue.isRunning(sessionId) || !!rt.restarts.restartRuns?.get(sessionId)
  const changingLocation = rt.sessionCheckouts.worktreeMoves.has(sessionId)
    || continuation?.state === 'pending' || continuation?.state === 'continuing'
  return starting || queued || changingLocation || workspaceTurnRunning(rt, record, lineage)
}

function workspaceTurnRunning(rt: SessionRuntime, record: SessionRecord, lineage: SessionLineageResolution): boolean {
  const { sessionId } = record
  const status = rt.activeSessions.get(sessionId)?.status
  const thread = lineage.active.providerSessionId
  return record.status === 'running' || rt.activeRunRequests.has(sessionId) || !!rt.turns.stoppable(sessionId)
    || (status !== undefined && isSessionBusyStatus(status)) || rt.handoffs.hasBackgroundWork(sessionId)
    || !!(thread && rt.backends.get(lineage.active.provider)?.isSessionRunning(thread))
}

function indexedWorkspaceThread(record: SessionRecord): SessionLineageResolution | null {
  const indexed = getIndexedSession(record.sessionId)
  if (!indexed || !isAbsolute(indexed.cwd) || indexed.provider !== record.provider) return null
  const active = {
    position: 0, provider: indexed.provider, providerSessionId: indexed.sessionId,
    cwd: indexed.cwd, startedAt: record.createdAt, endedAt: null,
  }
  return { sessionId: record.sessionId, members: [active], active, lineageToken: '' }
}

async function readWorkspace(rt: SessionRuntime, sessionId: string, actor: Actor) {
  const { principal } = actor
  if (principal.kind === 'guest' || principal.kind === 'runner') throw new Error('This connection cannot move sessions.')
  const record = await getSessionRecord(recordScopeOf(principal), sessionId)
  if (!record?.cwd || record.runnerHostId || !isAbsolute(record.cwd)) {
    throw new Error('Open the session on the host that holds it.')
  }
  const lineage = resolveSessionLineageById(sessionId) ?? indexedWorkspaceThread(record)
  if (!lineage) throw new Error('Open the session on the host that holds it.')
  if (rt.sessionSync?.newerCopyOf(sessionId)) throw new Error('Open the session on the host with its latest copy.')
  rt.dispatch.assertSessionCurrent(sessionId)
  // The provider thread can stay in the previous checkout until the next turn starts.
  const cwd = rt.sessionCheckouts.sessionCheckoutPaths.get(sessionId) ?? record.cwd
  if (!isAbsolute(cwd)) throw new Error('This session has no workspace folder.')
  const initialPath = principal.kind === 'org-member' ? projectsRootFor(principal) : undefined
  return { record, lineage, cwd, initialPath }
}

export async function sessionWorkspace(rt: SessionRuntime, request: SessionWorkspaceRequest, actor: Actor): Promise<SessionWorkspaceState> {
  const { sessionId, move } = request
  const { record, lineage, cwd, initialPath } = await readWorkspace(rt, sessionId, actor)
  const missing = await directoryMissing(cwd)
  const busy = workspaceBusy(rt, record, lineage) || rt.workspaceMoves.has(sessionId)
  if (!move) {
    return { cwd, projectRoot: isChat(cwd) ? null : record.projectRoot ?? cwd, missing, busy, moved: false, initialPath }
  }
  if (move.from !== cwd) throw new Error('The session changed. Open the folder picker again.')
  assertMovable(record, lineage)
  if (busy) throw new Error('Wait for running and queued work to finish before moving this session.')
  return moveWorkspace(rt, record, lineage, actor, move, cwd, initialPath, true)
}

export async function moveWorkspaceAtTurnEnd(rt: SessionRuntime, sessionId: string, from: string, folder: string, actor: Actor): Promise<void> {
  const { record, lineage, cwd } = await readWorkspace(rt, sessionId, actor)
  if (cwd !== from && await realPathOf(cwd) !== await realPathOf(from)) throw new Error('The session changed folders before the turn ended.')
  if (rt.workspaceMoves.has(sessionId) || rt.sessionCheckouts.worktreeMoves.has(sessionId)) throw new Error('The session is already moving.')
  assertMovable(record, lineage)
  await moveWorkspace(rt, record, lineage, actor, { from: cwd, folder }, cwd, undefined, false)
}

function assertMovable(record: SessionRecord, lineage: SessionLineageResolution): void {
  if (record.delegation) throw new Error('A delegated session keeps its workspace folder.')
  if (lineage.active.providerSessionId === null && lineage.members.at(-2)?.provider !== lineage.active.provider) {
    throw new Error('Wait for the current handoff to finish before moving this session.')
  }
}

async function moveWorkspace(
  rt: SessionRuntime, record: SessionRecord, lineage: SessionLineageResolution, actor: Actor,
  move: NonNullable<SessionWorkspaceRequest['move']>, cwd: string, initialPath: string | undefined, checksBusy: boolean,
): Promise<SessionWorkspaceState> {
  const { sessionId } = record
  rt.workspaceMoves.add(sessionId)
  let emptyChat: string | undefined
  let resumes = false
  try {
    const destination = move.folder === null
      ? { cwd: chatFolderFor(randomUUID(), actor.principal), projectRoot: null }
      : await replacementFolder(move.folder)
    if (move.folder === null) emptyChat = destination.cwd
    if (destination.cwd === cwd) throw new Error('Choose a different folder.')
    if (checksBusy && workspaceBusy(rt, record, lineage)) throw new Error('Wait for running and queued work to finish before moving this session.')
    if (move.onlyIfMissing && !await directoryMissing(cwd)) throw new Error('The workspace folder is available again.')
    if (await directoryMissing(destination.cwd)) throw new Error('The selected folder is missing.')
    await moveSessionRecord(record, lineage, destination.cwd, destination.projectRoot)
    emptyChat = undefined
    rt.activeSessions.delete(sessionId)
    rt.sessionCheckouts.setSessionGitEnvironment(sessionId, destination.cwd, null)
    rt.taskFolders.workspaceMoved(sessionId)
    rt.sessionFolders.workspaceMoved(sessionId)
    rt.handoffs.workspaceMoved(sessionId)
    rt.launcher.failedSetupPrompts.delete(sessionId)
    if (move.onlyIfMissing) resumes = true
    else rt.launcher.promptsAwaitingFolder.delete(sessionId)
    rt.publish(sessionId, { type: 'session_workspace', ...destination })
    const moved: Extract<ActivityKind, { kind: 'moved_to_folder' }> = { kind: 'moved_to_folder', path: destination.projectRoot ?? destination.cwd }
    if (move.folder === null) moved.chat = true
    await rt.recordActivity({ kind: 'session', id: sessionId }, actor, moved)
    rt.emit('session-index-updated', {
      provider: record.provider,
      projectPaths: [record.projectPath, encodePathAsFolder(destination.cwd)],
      sessionIds: [sessionId],
    })
    return { ...destination, missing: false, busy: false, moved: true, initialPath }
  } finally {
    rt.workspaceMoves.delete(sessionId)
    if (resumes) rt.launcher.resumeAfterFolderChoice(sessionId)
    if (emptyChat) await rmdir(emptyChat).catch(() => {})
  }
}
