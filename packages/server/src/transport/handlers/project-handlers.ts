import { resolve } from 'node:path'
import { z } from 'zod'
import { projectListOptionsSchema, projectSchema, type Project, type ProjectFolderScan, type TaskFolder } from '@solus/contracts/projects'
import { isInsideHostPath } from '@solus/contracts/host-path'
import { HOST_USE, permissionsAllow } from '@solus/contracts/permissions'
import { permissionsFor } from '../../admission/access-policy'
import { getHostId } from '../../admission/auth'
import { projectsFor } from '../../data/projects/projects'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { membersReadOf, scanFolder } from '../../files/project-members'
import { expandHome } from '../../files/host-path'
import { findTaskFolderContaining } from '../../git/task-folder-store'
import { machineKind } from '../../host/machine-kind'
import { createLogger } from '../../logger'
import { setupProjectsRoot } from '../../workspace'
import type { SessionFolders } from '../../execution/sessions/session-folders'
import type { SessionTaskFolders } from '../../execution/sessions/session-task-folders'
import type { HandlerCtx, SolusServer } from '../server'

const log = createLogger('projects', 'project-handlers.ts')

const projectIdSchema = z.string().min(1).max(200)
const sessionIdSchema = z.string().min(1).max(256)
const folderPathSchema = z.string().min(1).max(4096)

export async function receiveSessionProject(sent: Project | undefined, caller: Pick<HandlerCtx, 'principal' | 'actor'>): Promise<string | null> {
  if (sent === undefined || !permissionsAllow(permissionsFor(caller.principal), HOST_USE)) return null
  const project = projectSchema.parse(sent)
  try {
    await projectsFor(caller.actor).save(project)
  } catch (error) {
    log.warn('session_project_save_failed', { projectId: project.id, error: error instanceof Error ? error.message : String(error) })
  }
  return project.id
}

function withSharedRoot(scan: ProjectFolderScan): ProjectFolderScan {
  if (machineKind() !== 'cloud') return scan
  const sharedRoot = setupProjectsRoot()
  return isInsideHostPath(sharedRoot, scan.path) ? scan : { ...scan, outsideSharedRoot: sharedRoot }
}

export function registerProjectHandlers(
  server: SolusServer,
  sessionFolders: Pick<SessionFolders, 'attach' | 'detach'>,
  taskFolders: Pick<SessionTaskFolders, 'addRepository' | 'candidates'>,
): void {
  server.register('projectList', ([options], ctx) => projectsFor(ctx.actor).list(projectListOptionsSchema.parse(options ?? {})))
  server.register('projectSave', ([project], ctx) => {
    return projectsFor(ctx.actor).save(projectSchema.parse(project))
  })
  server.register('projectMemberFolders', async ([projectId], ctx) => {
    const project = await projectsFor(ctx.actor).get(projectIdSchema.parse(projectId))
    if (!project || project.deletedAt !== null) throw new Error('This host has no copy of that project.')
    return membersReadOf(project, getHostId())
  })
  server.register('projectScanFolder', async ([path], ctx) => {
    const clientPath = z.string().min(1).max(4096).parse(path)
    assertPathInScope('projectScanFolder', ctx.principal, expandHome(clientPath))
    return withSharedRoot(await scanFolder(clientPath))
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
    const { projectId: _projectId, sessionId: _sessionId, createdAt: _createdAt, ...taskFolder } = record
    return taskFolder
  })
  server.register('sessionAddRepositoryWorktree', ([sessionId, repositoryPath], ctx) => {
    return taskFolders.addRepository(sessionIdSchema.parse(sessionId), folderPathSchema.parse(repositoryPath), ctx.actor)
  })
  server.register('sessionWorktreeCandidates', ([sessionId], ctx) => taskFolders.candidates(sessionIdSchema.parse(sessionId), ctx.actor))
}
