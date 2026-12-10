import { homedir } from 'node:os'
import { dirname, parse, resolve } from 'node:path'
import type { ActivityKind } from '@solus/contracts/activity'
import { isChat } from '@solus/contracts/chat'
import { projectsHolding, nextUpdatedAt, rootHeldElsewhere, rootRefusal } from '@solus/client-core/projects'
import { projectFolders } from '@solus/client-core/project-folders'
import { plainProjectName, type Project, type ProjectRoot, type SessionAttachedFolder } from '@solus/contracts/projects'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { projectsFor } from '../../data/projects/projects'
import { folderStateOf, isContainer } from '../../files/project-members'
import { resolveRepositoryKey } from '../../git/git-helpers'
import { findTaskFolderContaining, projectRootOfPath } from '../../git/task-folder-store'
import { runOneAtATime } from '../../lib/concurrency'
import { createLogger } from '../../logger'
import { isInsideRoot, realPathOf } from '../../paths'
import { resolveHomePath } from '../../platform/paths'
import { isOutsideProjects, listFolders } from '../../project-config/projects-manifest'
import { listedProjectHolding } from './attach-target'

const log = createLogger('SessionRuntime', 'session-project-formation.ts')


export interface SessionProject {
  project: Project
  formed: boolean
  plainName?: string
}

export function formationActivity(project: Project): Extract<ActivityKind, { kind: 'codebase_formed' }> {
  return { kind: 'codebase_formed', codebaseId: project.id, name: project.name }
}

export function hasNoRule(projectFolder: string, actor: Actor): boolean {
  return actor.principal.kind === 'guest' || isChat(projectFolder)
}

export async function holdsTooMuch(projectFolder: string): Promise<boolean> {
  const realFolder = await realPathOf(projectFolder)
  if (isOutsideProjects(projectFolder) || parse(realFolder).root === realFolder) return true
  for (const home of new Set([resolveHomePath('~'), homedir()])) {
    if (await realPathOf(home) === realFolder) return true
  }
  return false
}

export interface FormationPlace {
  workingDirectory: string
  repositoryRoot?: string | null
}

export function projectFolderOf(place: FormationPlace): string {
  if (place.repositoryRoot) return resolve(resolveHomePath(place.repositoryRoot))
  const standsInFor = findTaskFolderContaining(place.workingDirectory)
  return resolve(resolveHomePath(standsInFor ? standsInFor.primaryRepositoryPath : place.workingDirectory))
}

async function wasRemovedByAPerson(roots: readonly string[], actor: Actor): Promise<boolean> {
  const hostId = getHostId()
  const wanted = await realPathsOf(roots)
  for (const project of await projectsFor(actor).list({ includeDeleted: true })) {
    if (project.deletedAt === null || project.roots.length !== roots.length) continue
    if (projectFolders({ roots: project.roots, repositories: project.details?.repositories }).some((folder) => folder.roots.every((root) => root.hostId !== hostId))) continue
    const removed = await realPathsOf(project.roots.map((root) => root.path))
    if (removed.size === wanted.size && [...wanted].every((path) => removed.has(path))) return true
  }
  return false
}

async function realPathsOf(paths: readonly string[]): Promise<Set<string>> {
  return new Set(await Promise.all(paths.map((path) => realPathOf(path))))
}

async function freeNameFor(base: string, actor: Actor, exceptId?: string): Promise<string> {
  const taken = new Set((await projectsFor(actor).list()).filter((project) => project.id !== exceptId).map((project) => project.name))
  if (!taken.has(base)) return base
  for (let number = 2; ; number++) {
    if (!taken.has(`${base} ${number}`)) return `${base} ${number}`
  }
}

async function existingProjectOf(projectFolder: string, actor: Actor): Promise<Project | 'none' | 'several'> {
  const holders = await projectsFor(actor).ofFolder(getHostId(), projectFolder)
  if (holders.length === 0) return 'none'
  return holders.length === 1 ? holders[0] : 'several'
}

export async function rootOf(path: string): Promise<ProjectRoot> {
  const root: ProjectRoot = { hostId: getHostId(), path, name: '' }
  if (await isContainer(path)) return { ...root, container: true }
  const repositoryKey = await folderStateOf(path) === 'git' ? await resolveRepositoryKey(path) : null
  return repositoryKey ? { ...root, repositoryKey } : root
}

async function makeProject(sessionId: string | null, roots: ProjectRoot[], name: string, actor: Actor): Promise<Project> {
  const project = await projectsFor(actor).save({
    id: crypto.randomUUID(),
    name,
    roots,
    updatedAt: Date.now(),
    deletedAt: null,
  })
  log.info('session_project_formed', { sessionId, projectId: project.id, projectFolder: roots[0]?.path, rootCount: project.roots.length, container: roots.length === 1 })
  return project
}

export async function projectOfProjectFolder(projectFolder: string, actor: Actor): Promise<Project | null> {
  if (hasNoRule(projectFolder, actor)) return null
  const existing = await existingProjectOf(projectFolder, actor)
  return existing === 'none' || existing === 'several' ? null : existing
}

export async function containerProjectOf(sessionId: string | null, folder: string, actor: Actor): Promise<SessionProject | null> {
  if (hasNoRule(folder, actor) || await holdsTooMuch(folder) || !await isContainer(folder)) return null
  return runOneAtATime(`project-formation:${await realPathOf(folder)}`, async () => {
    const existing = await existingProjectOf(folder, actor)
    if (existing === 'several') return null
    if (existing !== 'none') return { project: existing, formed: false }
    if (rootHeldElsewhere(await projectsFor(actor).list(), null, { hostId: getHostId(), path: folder })) return null
    if (await wasRemovedByAPerson([folder], actor)) return null
    const name = await freeNameFor(hostPathBaseName(folder) || folder, actor)
    return { project: await makeProject(sessionId, [{ hostId: getHostId(), path: folder, name: '', container: true }], name, actor), formed: true }
  })
}

export async function formContainerProjects(path: string, actor: Actor): Promise<void> {
  try {
    const folder = resolve(projectRootOfPath(resolveHomePath(path)))
    const candidates = [folder]
    if (await folderStateOf(folder) === 'git') {
      const above = [dirname(folder), dirname(dirname(folder))]
      const listed = new Set(await Promise.all((await listFolders()).map((project) => realPathOf(project.path))))
      for (const each of above) {
        if (listed.has(await realPathOf(each))) candidates.push(each)
      }
    }
    for (const candidate of candidates) await containerProjectOf(null, candidate, actor)
  } catch (error) {
    log.warn('container_project_not_formed', { path, error: error instanceof Error ? error.message : String(error) })
  }
}

export interface FormationOffer {
  roots: [string, string]
  name: string
  joins: Project | null
}

export async function formationFor(projectFolder: string, attached: SessionAttachedFolder, actor: Actor): Promise<FormationOffer | null> {
  if (hasNoRule(projectFolder, actor) || attached.source === 'codebase') return null
  const [realProject, realAttached] = await Promise.all([realPathOf(projectFolder), realPathOf(attached.path)])
  if (isInsideRoot(realProject, realAttached) || isInsideRoot(realAttached, realProject)) return null
  const isRepository = attached.source !== 'observed' && await folderStateOf(attached.path) === 'git'
  if (!isRepository && !await listedProjectHolding(attached.path)) return null
  const roots: [string, string] = [projectFolder, resolve(attached.path)]
  const hostId = getHostId()
  const projects = await projectsFor(actor).list()
  if (rootHeldElsewhere(projects, null, { hostId, path: roots[1] })) return null
  const holders = projectsHolding(projects, { hostId, path: projectFolder })
  if (holders.length === 1) {
    const joins = holders[0]!
    return rootRefusal(joins.roots, { hostId, path: roots[1] }) ? null : { roots, name: joins.name, joins }
  }
  if (rootHeldElsewhere(projects, null, { hostId, path: projectFolder }) || await holdsTooMuch(projectFolder)) return null
  if (await wasRemovedByAPerson(roots, actor)) return null
  const plain = plainProjectName(roots.map((path) => hostPathBaseName(path) || path))
  return { roots, name: await freeNameFor(plain, actor), joins: null }
}

async function joinProject(sessionId: string, joins: Project, path: string, actor: Actor): Promise<Project> {
  const project = await projectsFor(actor).save({
    ...joins,
    roots: [...joins.roots, await rootOf(path)],
    updatedAt: nextUpdatedAt(joins, Date.now()),
  })
  log.info('session_project_root_added', { sessionId, projectId: project.id, path })
  return project
}

export async function projectForAttachedFolder(
  sessionId: string,
  projectFolder: string,
  attached: SessionAttachedFolder,
  actor: Actor,
  name?: string,
): Promise<SessionProject | null> {
  if (!await formationFor(projectFolder, attached, actor)) return null
  return runOneAtATime(`project-formation:${await realPathOf(projectFolder)}`, async () => {
    const offer = await formationFor(projectFolder, attached, actor)
    if (!offer) {
      const existing = await existingProjectOf(projectFolder, actor)
      return existing === 'none' || existing === 'several' ? null : { project: existing, formed: false }
    }
    if (offer.joins) return { project: await joinProject(sessionId, offer.joins, offer.roots[1], actor), formed: false }
    const roots = await Promise.all(offer.roots.map((path) => rootOf(path)))
    const given = name?.trim()
    if (given && given !== offer.name) return { project: await makeProject(sessionId, roots, await freeNameFor(given, actor), actor), formed: true }
    return { project: await makeProject(sessionId, roots, offer.name, actor), formed: true, plainName: offer.name }
  })
}

export async function renameFormed(projectId: string, plainName: string, generatedName: string, actor: Actor): Promise<Project | null> {
  const current = await projectsFor(actor).get(projectId)
  if (!current || current.deletedAt !== null || current.name !== plainName) return null
  const name = await freeNameFor(generatedName, actor, projectId)
  if (name === current.name) return null
  return projectsFor(actor).save({
    ...current,
    name,
    updatedAt: nextUpdatedAt(current, Date.now()),
  })
}
