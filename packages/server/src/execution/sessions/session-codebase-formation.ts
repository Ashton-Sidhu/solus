import { homedir } from 'node:os'
import { dirname, parse, resolve } from 'node:path'
import type { ActivityKind } from '@solus/contracts/activity'
import { isChat } from '@solus/contracts/chat'
import { codebasesHolding, nextUpdatedAt, rootHeldElsewhere, rootRefusal } from '@solus/client-core/codebases'
import { plainCodebaseName, type Codebase, type CodebaseRoot, type SessionAttachedFolder } from '@solus/contracts/codebases'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { Actor } from '../../admission/actor'
import { getInstallationId } from '../../admission/auth'
import { codebasesFor } from '../../data/codebases/codebases'
import { folderStateOf, isContainer } from '../../files/codebase-members'
import { findTaskFolderContaining, projectRootOfPath } from '../../git/task-folder-store'
import { runOneAtATime } from '../../lib/concurrency'
import { createLogger } from '../../logger'
import { isInsideRoot, realPathOf } from '../../paths'
import { resolveHomePath } from '../../platform/paths'
import { isOutsideProjects, listProjects } from '../../project-config/projects-manifest'
import { listedProjectHolding } from './attach-target'

const log = createLogger('SessionRuntime', 'session-codebase-formation.ts')


export interface SessionCodebase {
  codebase: Codebase
  formed: boolean
  plainName?: string
}

export function formationActivity(codebase: Codebase): Extract<ActivityKind, { kind: 'codebase_formed' }> {
  return { kind: 'codebase_formed', codebaseId: codebase.id, name: codebase.name }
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
  const installationId = getInstallationId()
  const wanted = await realPathsOf(roots)
  for (const codebase of await codebasesFor(actor).list({ includeDeleted: true })) {
    if (codebase.deletedAt === null || codebase.roots.length !== roots.length) continue
    if (codebase.roots.some((root) => root.installationId !== installationId)) continue
    const removed = await realPathsOf(codebase.roots.map((root) => root.path))
    if (removed.size === wanted.size && [...wanted].every((path) => removed.has(path))) return true
  }
  return false
}

async function realPathsOf(paths: readonly string[]): Promise<Set<string>> {
  return new Set(await Promise.all(paths.map((path) => realPathOf(path))))
}

async function freeNameFor(base: string, actor: Actor, exceptId?: string): Promise<string> {
  const taken = new Set((await codebasesFor(actor).list()).filter((codebase) => codebase.id !== exceptId).map((codebase) => codebase.name))
  if (!taken.has(base)) return base
  for (let number = 2; ; number++) {
    if (!taken.has(`${base} ${number}`)) return `${base} ${number}`
  }
}

async function existingCodebaseOf(projectFolder: string, actor: Actor): Promise<Codebase | 'none' | 'several'> {
  const holders = await codebasesFor(actor).ofFolder(getInstallationId(), projectFolder)
  if (holders.length === 0) return 'none'
  return holders.length === 1 ? holders[0] : 'several'
}

export async function rootOf(path: string): Promise<CodebaseRoot> {
  const root: CodebaseRoot = { installationId: getInstallationId(), path, name: '' }
  return await isContainer(path) ? { ...root, container: true } : root
}

async function makeCodebase(sessionId: string | null, roots: CodebaseRoot[], name: string, actor: Actor): Promise<Codebase> {
  const codebase = await codebasesFor(actor).save({
    id: crypto.randomUUID(),
    name,
    roots,
    updatedAt: Date.now(),
    deletedAt: null,
  })
  log.info('session_codebase_formed', { sessionId, codebaseId: codebase.id, projectFolder: roots[0]?.path, rootCount: codebase.roots.length, container: roots.length === 1 })
  return codebase
}

export async function codebaseOfProjectFolder(projectFolder: string, actor: Actor): Promise<Codebase | null> {
  if (hasNoRule(projectFolder, actor)) return null
  const existing = await existingCodebaseOf(projectFolder, actor)
  return existing === 'none' || existing === 'several' ? null : existing
}

export async function containerCodebaseOf(sessionId: string | null, folder: string, actor: Actor): Promise<SessionCodebase | null> {
  if (hasNoRule(folder, actor) || await holdsTooMuch(folder) || !await isContainer(folder)) return null
  return runOneAtATime(`codebase-formation:${await realPathOf(folder)}`, async () => {
    const existing = await existingCodebaseOf(folder, actor)
    if (existing === 'several') return null
    if (existing !== 'none') return { codebase: existing, formed: false }
    if (rootHeldElsewhere(await codebasesFor(actor).list(), null, { installationId: getInstallationId(), path: folder })) return null
    if (await wasRemovedByAPerson([folder], actor)) return null
    const name = await freeNameFor(hostPathBaseName(folder) || folder, actor)
    return { codebase: await makeCodebase(sessionId, [{ installationId: getInstallationId(), path: folder, name: '', container: true }], name, actor), formed: true }
  })
}

export async function formContainerCodebases(path: string, actor: Actor): Promise<void> {
  try {
    const folder = resolve(projectRootOfPath(resolveHomePath(path)))
    const candidates = [folder]
    if (await folderStateOf(folder) === 'git') {
      const above = [dirname(folder), dirname(dirname(folder))]
      const listed = new Set(await Promise.all((await listProjects()).map((project) => realPathOf(project.path))))
      for (const each of above) {
        if (listed.has(await realPathOf(each))) candidates.push(each)
      }
    }
    for (const candidate of candidates) await containerCodebaseOf(null, candidate, actor)
  } catch (error) {
    log.warn('container_codebase_not_formed', { path, error: error instanceof Error ? error.message : String(error) })
  }
}

export interface FormationOffer {
  roots: [string, string]
  name: string
  joins: Codebase | null
}

export async function formationFor(projectFolder: string, attached: SessionAttachedFolder, actor: Actor): Promise<FormationOffer | null> {
  if (hasNoRule(projectFolder, actor) || attached.source === 'codebase') return null
  const [realProject, realAttached] = await Promise.all([realPathOf(projectFolder), realPathOf(attached.path)])
  if (isInsideRoot(realProject, realAttached) || isInsideRoot(realAttached, realProject)) return null
  const isRepository = attached.source !== 'observed' && await folderStateOf(attached.path) === 'git'
  if (!isRepository && !await listedProjectHolding(attached.path)) return null
  const roots: [string, string] = [projectFolder, resolve(attached.path)]
  const installationId = getInstallationId()
  const codebases = await codebasesFor(actor).list()
  if (rootHeldElsewhere(codebases, null, { installationId, path: roots[1] })) return null
  const holders = codebasesHolding(codebases, { installationId, path: projectFolder })
  if (holders.length === 1) {
    const joins = holders[0]!
    return rootRefusal(joins.roots, { installationId, path: roots[1] }) ? null : { roots, name: joins.name, joins }
  }
  if (rootHeldElsewhere(codebases, null, { installationId, path: projectFolder }) || await holdsTooMuch(projectFolder)) return null
  if (await wasRemovedByAPerson(roots, actor)) return null
  const plain = plainCodebaseName(roots.map((path) => hostPathBaseName(path) || path))
  return { roots, name: await freeNameFor(plain, actor), joins: null }
}

async function joinCodebase(sessionId: string, joins: Codebase, path: string, actor: Actor): Promise<Codebase> {
  const codebase = await codebasesFor(actor).save({
    ...joins,
    roots: [...joins.roots, await rootOf(path)],
    updatedAt: nextUpdatedAt(joins, Date.now()),
  })
  log.info('session_codebase_root_added', { sessionId, codebaseId: codebase.id, path })
  return codebase
}

export async function codebaseForAttachedFolder(
  sessionId: string,
  projectFolder: string,
  attached: SessionAttachedFolder,
  actor: Actor,
  name?: string,
): Promise<SessionCodebase | null> {
  if (!await formationFor(projectFolder, attached, actor)) return null
  return runOneAtATime(`codebase-formation:${await realPathOf(projectFolder)}`, async () => {
    const offer = await formationFor(projectFolder, attached, actor)
    if (!offer) {
      const existing = await existingCodebaseOf(projectFolder, actor)
      return existing === 'none' || existing === 'several' ? null : { codebase: existing, formed: false }
    }
    if (offer.joins) return { codebase: await joinCodebase(sessionId, offer.joins, offer.roots[1], actor), formed: false }
    const roots = await Promise.all(offer.roots.map((path) => rootOf(path)))
    const given = name?.trim()
    if (given && given !== offer.name) return { codebase: await makeCodebase(sessionId, roots, await freeNameFor(given, actor), actor), formed: true }
    return { codebase: await makeCodebase(sessionId, roots, offer.name, actor), formed: true, plainName: offer.name }
  })
}

export async function renameFormed(codebaseId: string, plainName: string, generatedName: string, actor: Actor): Promise<Codebase | null> {
  const current = await codebasesFor(actor).get(codebaseId)
  if (!current || current.deletedAt !== null || current.name !== plainName) return null
  const name = await freeNameFor(generatedName, actor, codebaseId)
  if (name === current.name) return null
  return codebasesFor(actor).save({
    ...current,
    name,
    updatedAt: nextUpdatedAt(current, Date.now()),
  })
}
