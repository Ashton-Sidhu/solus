import { resolve } from 'node:path'
import { z } from 'zod'
import { codebaseListOptionsSchema, codebaseSchema, type Codebase, type TaskFolder } from '@solus/contracts/codebases'
import { HOST_USE, permissionsAllow } from '@solus/contracts/permissions'
import { permissionsFor } from '../../admission/access-policy'
import { getInstallationId } from '../../admission/auth'
import { codebasesFor } from '../../data/codebases/codebases'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { membersReadOf, scanFolder } from '../../files/codebase-members'
import { expandHome } from '../../files/host-path'
import { findTaskFolderContaining } from '../../git/task-folder-store'
import { createLogger } from '../../logger'
import type { SessionFolders } from '../../execution/sessions/session-folders'
import type { SessionTaskFolders } from '../../execution/sessions/session-task-folders'
import type { HandlerCtx, SolusServer } from '../server'

const log = createLogger('codebases', 'codebase-handlers.ts')

const codebaseIdSchema = z.string().min(1).max(200)
const sessionIdSchema = z.string().min(1).max(256)
const folderPathSchema = z.string().min(1).max(4096)

export async function receiveSessionCodebase(sent: Codebase | undefined, caller: Pick<HandlerCtx, 'principal' | 'actor'>): Promise<string | null> {
  if (sent === undefined || !permissionsAllow(permissionsFor(caller.principal), HOST_USE)) return null
  const codebase = codebaseSchema.parse(sent)
  try {
    await codebasesFor(caller.actor).save(codebase)
  } catch (error) {
    log.warn('session_codebase_save_failed', { codebaseId: codebase.id, error: error instanceof Error ? error.message : String(error) })
  }
  return codebase.id
}

export function registerCodebaseHandlers(
  server: SolusServer,
  sessionFolders: Pick<SessionFolders, 'attach' | 'detach'>,
  taskFolders: Pick<SessionTaskFolders, 'addRepository' | 'candidates'>,
): void {
  server.register('codebaseList', ([options], ctx) => codebasesFor(ctx.actor).list(codebaseListOptionsSchema.parse(options ?? {})))
  server.register('codebaseSave', ([codebase], ctx) => {
    return codebasesFor(ctx.actor).save(codebaseSchema.parse(codebase))
  })
  server.register('codebaseMembers', async ([codebaseId], ctx) => {
    const codebase = await codebasesFor(ctx.actor).get(codebaseIdSchema.parse(codebaseId))
    if (!codebase || codebase.deletedAt !== null) throw new Error('This host has no copy of that codebase.')
    return membersReadOf(codebase, getInstallationId())
  })
  server.register('codebaseScanFolder', ([path], ctx) => {
    const clientPath = z.string().min(1).max(4096).parse(path)
    assertPathInScope('codebaseScanFolder', ctx.principal, expandHome(clientPath))
    return scanFolder(clientPath)
  })
  server.register('sessionAttachFolder', ([sessionId, path], ctx) => {
    return sessionFolders.attach(sessionIdSchema.parse(sessionId), folderPathSchema.parse(path), 'attached', ctx.actor, { byName: true })
  })
  server.register('sessionDetachFolder', ([sessionId, path], ctx) => {
    return sessionFolders.detach(sessionIdSchema.parse(sessionId), folderPathSchema.parse(path), ctx.actor)
  })
  server.register('taskFolderOf', ([path], ctx): TaskFolder | null => {
    const folder = resolve(expandHome(folderPathSchema.parse(path)))
    assertPathInScope('taskFolderOf', ctx.principal, folder)
    const record = findTaskFolderContaining(folder)
    if (!record) return null
    const { codebaseId: _codebaseId, sessionId: _sessionId, createdAt: _createdAt, ...taskFolder } = record
    return taskFolder
  })
  server.register('sessionAddRepositoryWorktree', ([sessionId, repositoryPath], ctx) => {
    return taskFolders.addRepository(sessionIdSchema.parse(sessionId), folderPathSchema.parse(repositoryPath), ctx.actor)
  })
  server.register('sessionWorktreeCandidates', ([sessionId], ctx) => taskFolders.candidates(sessionIdSchema.parse(sessionId), ctx.actor))
}
