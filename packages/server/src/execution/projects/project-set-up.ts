import { resolve } from 'node:path'
import { projectRootKey, heldElsewhereText, nextUpdatedAt, rootHeldElsewhere, rootRefusal, sameRoots } from '@solus/client-core/projects'
import { withNamedRepositories } from '@solus/client-core/project-folders'
import type { Project, ProjectRoot } from '@solus/contracts/projects'
import { hostPathKey } from '@solus/contracts/host-path'
import type { ProjectRepository, ProjectSetUpRequest, ProjectSetUpResult, ProjectSetUpRow } from '@solus/contracts/shared-projects'
import { isKeptFolderKey } from '@solus/contracts/kept-folders'
import { ulid } from '@solus/contracts/ulid'
import type { Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { projectsFor } from '../../data/projects/projects'
import { sharedProjectCopy } from '../../data/shared-projects/copies'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { folderStateOf } from '../../files/project-members'
import { runOneAtATime } from '../../lib/concurrency'
import { createLogger } from '../../logger'
import { resolveHomePath } from '../../platform/paths'
import type { PrepareDispatchCheckout } from '../sessions/dispatch-repository'
import type { KeptFolders } from './kept-folders'
import { CheckoutFinder, keyOf, repositoryKeyAt, withKeysHere } from './project-checkouts'
import { projectSetupScriptOf, runProjectSetupScript } from './project-setup-script'

const log = createLogger('Projects', 'project-set-up.ts')

export const NO_SHARED_PROJECT_COPY = 'Solus has no copy of this project. Open the project list and try again.'
const ON_THIS_COMPUTER = 'On this computer'

export interface ProjectSetUpCaller {
  actor: Actor
  deviceId?: string
  signal?: AbortSignal
}

export interface ProjectSetUpDeps {
  prepareCheckout: PrepareDispatchCheckout
  folderList: () => Promise<string[]>
  isWanted?: (repositoryKey: string) => boolean
  keptFolders: Pick<KeptFolders, 'clone'>
}

interface ProjectToSetUp {
  stored: Project | null
  base: Project
  repositories: ProjectRepository[] | null
}

async function projectToSetUp(request: ProjectSetUpRequest, projects: readonly Project[], actor: Actor): Promise<ProjectToSetUp> {
  if (request.sharedProjectId !== undefined) {
    const { sharedProjectId } = request
    const shared = sharedProjectCopy(sharedProjectId)
    if (!shared) throw new Error(NO_SHARED_PROJECT_COPY)
    const stored = projects.find((project) => project.details?.sharedProjectId === sharedProjectId) ?? null
    const base: Project = stored ?? { id: ulid(), name: shared.name, roots: [], updatedAt: 0, deletedAt: null, details: { sharedProjectId } }
    return { stored, base: { ...base, name: shared.name, ...(shared.badge && { badge: shared.badge }) }, repositories: shared.repositories }
  }
  const stored = await projectsFor(actor).get(request.projectId ?? '')
  if (!stored || stored.deletedAt !== null) throw new Error('This host has no copy of that project.')
  return { stored, base: stored, repositories: null }
}

export function setUpProject(request: ProjectSetUpRequest, caller: ProjectSetUpCaller, deps: ProjectSetUpDeps): Promise<ProjectSetUpResult> {
  const lockKey = request.sharedProjectId !== undefined ? `shared:${request.sharedProjectId}` : `project:${request.projectId}`
  return runOneAtATime(`project-set-up:${lockKey}`, () => setUp(request, caller, deps))
}

class ProjectRoots {
  readonly rows: ProjectSetUpRow[] = []

  constructor(readonly roots: ProjectRoot[], private readonly hostId: string, private readonly projects: readonly Project[], private readonly projectId: string) {}

  heldElsewhere(path: string): string | null {
    const root = { hostId: this.hostId, path }
    const holder = rootHeldElsewhere(this.projects, this.projectId, root)
    return holder ? heldElsewhereText(root, holder) : null
  }

  here(repositoryKey: string): ProjectRoot | undefined {
    return this.roots.find((root) => root.hostId === this.hostId && root.repositoryKey && keyOf(root.repositoryKey) === repositoryKey)
  }

  drop(root: ProjectRoot): void {
    this.roots.splice(this.roots.indexOf(root), 1)
  }

  row(repository: ProjectRepository, state: ProjectSetUpRow['state'], path: string | null, message: string | null): void {
    this.rows.push({ repositoryKey: repository.repositoryKey, name: repository.name, state, path, message })
  }

  place(repository: ProjectRepository, path: string, state: 'done' | 'skipped'): void {
    const repositoryKey = keyOf(repository.repositoryKey)
    const root: ProjectRoot = { hostId: this.hostId, path, name: repository.name, repositoryKey }
    const refusal = rootRefusal(this.roots, root)
    if (refusal === 'limit') return this.row(repository, 'warning', path, 'The project has too many folders. Remove a folder, then set up again.')
    if (refusal === 'nested') return this.row(repository, 'skipped', path, ON_THIS_COMPUTER)
    if (refusal === 'duplicate') {
      const index = this.roots.findIndex((existing) => existing.hostId === this.hostId && hostPathKey(existing.path) === hostPathKey(path))
      this.roots[index] = { ...this.roots[index]!, repositoryKey }
    } else {
      this.roots.push(root)
    }
    this.row(repository, state, path, state === 'skipped' ? ON_THIS_COMPUTER : null)
  }
}

interface RepositorySetUp {
  organizationId: string | null
  request: ProjectSetUpRequest
  caller: ProjectSetUpCaller
  deps: ProjectSetUpDeps
  projectId: string
  roots: ProjectRoots
  finder: CheckoutFinder
  signal: AbortSignal
}

async function chooseFolder(repository: ProjectRepository, chosenPath: string, setUp: RepositorySetUp): Promise<void> {
  const repositoryKey = keyOf(repository.repositoryKey)
  const path = resolve(resolveHomePath(chosenPath))
  try {
    assertPathInScope('projectSetUp', setUp.caller.actor.principal, path)
    if (await repositoryKeyAt(path) !== repositoryKey) return setUp.roots.row(repository, 'error', path, `This folder is not a checkout of ${repository.repositoryKey}.`)
  } catch (error) {
    return setUp.roots.row(repository, 'error', path, error instanceof Error ? error.message : String(error))
  }
  const heldElsewhere = setUp.roots.heldElsewhere(path)
  if (heldElsewhere) return setUp.roots.row(repository, 'error', path, heldElsewhere)
  const existing = setUp.roots.here(repositoryKey)
  if (existing && hostPathKey(existing.path) !== hostPathKey(path)) setUp.roots.drop(existing)
  setUp.roots.place(repository, path, 'done')
}

async function setUpRepository(repository: ProjectRepository, setUp: RepositorySetUp): Promise<void> {
  const { roots, caller, projectId } = setUp
  const repositoryKey = keyOf(repository.repositoryKey)
  const chosen = setUp.request.folders?.find((folder) => keyOf(folder.repositoryKey) === repositoryKey)
  if (chosen) return chooseFolder(repository, chosen.path, setUp)
  const existing = roots.here(repositoryKey)
  if (existing) {
    if (await folderStateOf(existing.path) !== 'missing') return roots.row(repository, 'skipped', existing.path, ON_THIS_COMPUTER)
    roots.drop(existing)
  }
  const found = await setUp.finder.find(repositoryKey)
  if (found) return roots.place(repository, found, 'skipped')
  if (isKeptFolderKey(repositoryKey)) return cloneKept(repository, setUp)
  try {
    const path = resolve(resolveHomePath(await setUp.deps.prepareCheckout(
      { cloneUrl: `https://${repository.repositoryKey}.git` },
      { principal: caller.actor.principal, deviceId: caller.deviceId ?? getHostId() },
      { signal: setUp.signal, onOutput: () => {} },
      'repository',
    )))
    const heldElsewhere = roots.heldElsewhere(path)
    if (heldElsewhere) return roots.row(repository, 'error', path, heldElsewhere)
    roots.place(repository, path, 'done')
    log.info('project_repository_cloned', { projectId, repositoryKey, path })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    roots.row(repository, 'error', null, message)
    log.warn('project_repository_clone_failed', { projectId, repositoryKey, error: message })
  }
}

async function cloneKept(repository: ProjectRepository, setUp: RepositorySetUp): Promise<void> {
  const { roots, projectId } = setUp
  if (!setUp.organizationId) return roots.row(repository, 'error', null, 'Solus cannot read the organization of this project. Open the project list and try again.')
  try {
    const path = await setUp.deps.keptFolders.clone(setUp.caller.actor.principal, setUp.organizationId, repository)
    roots.place(repository, path, 'done')
    log.info('project_kept_folder_cloned', { projectId, repositoryKey: repository.repositoryKey })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    roots.row(repository, 'error', null, message)
    log.warn('project_kept_folder_clone_failed', { projectId, repositoryKey: repository.repositoryKey, error: message })
  }
}

async function setUp(request: ProjectSetUpRequest, caller: ProjectSetUpCaller, deps: ProjectSetUpDeps): Promise<ProjectSetUpResult> {
  const { actor } = caller
  const hostId = getHostId()
  const projects = await projectsFor(actor).list()
  const { stored, base, repositories: sharedRepositories } = await projectToSetUp(request, projects, actor)
  const roots = new ProjectRoots(await withKeysHere(base.roots, hostId), hostId, projects, base.id)
  const signal = caller.signal ?? new AbortController().signal
  const finder = new CheckoutFinder((path) => !!roots.heldElsewhere(path), deps.folderList)
  const sharedProjectId = request.sharedProjectId ?? base.details?.sharedProjectId
  const organizationId = sharedProjectId ? sharedProjectCopy(sharedProjectId)?.organizationId ?? null : null
  for (const repository of sharedRepositories ?? withNamedRepositories({ ...base, roots: roots.roots }).details?.repositories ?? []) {
    if (deps.isWanted && !deps.isWanted(keyOf(repository.repositoryKey))) continue
    await setUpRepository(repository, { organizationId, request, caller, deps, projectId: base.id, roots, finder, signal })
  }
  const project = await savedOverEdits({ ...base, roots: roots.roots }, stored, actor)
  const script = project ? await scriptOf(project, hostId, signal) : null
  const { rows } = roots
  const count = (state: ProjectSetUpRow['state']) => rows.filter((row) => row.state === state).length
  log.info('project_set_up', {
    projectId: base.id,
    sharedProjectId: request.sharedProjectId,
    saved: !!project,
    done: count('done'),
    skipped: count('skipped'),
    warnings: count('warning'),
    errors: count('error'),
    script: script?.state ?? null,
  })
  return { projectId: project?.id ?? base.id, rows, script }
}

async function scriptOf(project: Project, hostId: string, signal: AbortSignal): Promise<ProjectSetUpResult['script']> {
  if (!projectSetupScriptOf(project)) return null
  const folder = project.roots.find((root) => root.hostId === hostId)?.path
  return folder ? runProjectSetupScript(project, folder, { signal }) : { state: 'skipped', output: '' }
}

async function latestCopyOf(next: Project, stored: Project | null, actor: Actor): Promise<Project | null> {
  if (stored) return projectsFor(actor).get(stored.id)
  const sharedProjectId = next.details?.sharedProjectId
  return sharedProjectId ? (await projectsFor(actor).list()).find((project) => project.details?.sharedProjectId === sharedProjectId) ?? null : null
}

function repositoryKeysOf(project: Project | null): string[] {
  return (project?.details?.repositories ?? []).map((repository) => keyOf(repository.repositoryKey))
}

async function savedOverEdits(next: Project, stored: Project | null, actor: Actor): Promise<Project | null> {
  const latest = await latestCopyOf(next, stored, actor)
  if (latest?.updatedAt === stored?.updatedAt) return saved(next, stored, actor)
  if (!latest || latest.deletedAt !== null) return null
  const roots = latest.roots.map((root) => next.roots.find((made) => projectRootKey(made) === projectRootKey(root)) ?? root)
  const storedRootKeys = new Set(stored?.roots.map(projectRootKey))
  const keptRepositoryKeys = new Set(repositoryKeysOf(latest))
  const removedRepositoryKeys = new Set(repositoryKeysOf(stored).filter((repositoryKey) => !keptRepositoryKeys.has(repositoryKey)))
  for (const root of next.roots) {
    const wasRemoved = !!root.repositoryKey && removedRepositoryKeys.has(keyOf(root.repositoryKey))
    if (!wasRemoved && !storedRootKeys.has(projectRootKey(root)) && !rootRefusal(roots, root)) roots.push(root)
  }
  return saved({ ...latest, roots }, latest, actor)
}

async function saved(next: Project, stored: Project | null, actor: Actor): Promise<Project | null> {
  if (next.roots.length === 0) return stored
  const isSame = stored
    && stored.name === next.name
    && JSON.stringify(stored.badge) === JSON.stringify(next.badge)
    && sameRoots(next.roots, stored.roots)
  if (isSame) return stored
  const written: Project = { ...next, updatedAt: nextUpdatedAt(stored ?? undefined, Date.now()) }
  const kept = await projectsFor(actor).save(written)
  if (kept.updatedAt !== written.updatedAt) log.warn('project_set_up_record_not_newest', { projectId: next.id })
  return kept
}
