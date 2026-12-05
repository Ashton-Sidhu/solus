import { resolve } from 'node:path'
import { heldElsewhereText, nextUpdatedAt, rootHeldElsewhere, rootRefusal } from '@solus/client-core/codebases'
import type { Codebase, CodebaseRoot } from '@solus/contracts/codebases'
import { hostPathKey } from '@solus/contracts/host-path'
import type { ProjectRepository, ProjectSetUpRequest, ProjectSetUpResult, ProjectSetUpRow } from '@solus/contracts/shared-projects'
import { ulid } from '@solus/contracts/ulid'
import type { Actor } from '../../admission/actor'
import { getInstallationId } from '../../admission/auth'
import { codebasesFor } from '../../data/codebases/codebases'
import { sharedProjectCopy } from '../../data/shared-projects/copies'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { folderStateOf } from '../../files/codebase-members'
import { resolveRepositoryKey } from '../../git/git-helpers'
import { runOneAtATime } from '../../lib/concurrency'
import { createLogger } from '../../logger'
import { resolveHomePath } from '../../platform/paths'
import type { PrepareDispatchCheckout } from '../sessions/dispatch-repository'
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
}

const keyOf = (repositoryKey: string): string => repositoryKey.toLowerCase()

function repositoryName(repositoryKey: string): string {
  return repositoryKey.split('/').at(-1) || repositoryKey
}

async function repositoryKeyAt(path: string): Promise<string | null> {
  if (await folderStateOf(path) !== 'git') return null
  const repositoryKey = await resolveRepositoryKey(path)
  return repositoryKey ? keyOf(repositoryKey) : null
}

function localRepositories(codebase: Codebase): ProjectRepository[] {
  const byKey = new Map<string, ProjectRepository>()
  for (const repository of codebase.project?.repositories ?? []) byKey.set(keyOf(repository.repositoryKey), repository)
  for (const root of codebase.roots) {
    if (!root.repositoryKey || byKey.has(keyOf(root.repositoryKey))) continue
    byKey.set(keyOf(root.repositoryKey), { repositoryKey: root.repositoryKey, name: root.name || repositoryName(root.repositoryKey), defaultBranch: null })
  }
  return [...byKey.values()]
}

async function withKnownKeys(roots: readonly CodebaseRoot[], installationId: string): Promise<CodebaseRoot[]> {
  return Promise.all(roots.map(async (root) => {
    if (root.repositoryKey || root.container || root.installationId !== installationId) return root
    const repositoryKey = await repositoryKeyAt(root.path)
    return repositoryKey ? { ...root, repositoryKey } : root
  }))
}

class CheckoutFinder {
  private folderKeys: Promise<Map<string, string>> | null = null

  constructor(private readonly roots: ProjectRoots, private readonly folderList: () => Promise<string[]>) {}

  async find(repositoryKey: string): Promise<string | null> {
    return (await this.listedFolders()).get(repositoryKey) ?? null
  }

  private listedFolders(): Promise<Map<string, string>> {
    this.folderKeys ??= (async () => {
      const found = new Map<string, string>()
      for (const folder of await this.folderList()) {
        if (this.roots.heldElsewhere(folder)) continue
        const repositoryKey = await repositoryKeyAt(folder).catch(() => null)
        if (repositoryKey && !found.has(repositoryKey)) found.set(repositoryKey, folder)
      }
      return found
    })()
    return this.folderKeys
  }
}

interface ProjectToSetUp {
  stored: Codebase | null
  base: Codebase
  repositories: ProjectRepository[] | null
}

async function projectToSetUp(request: ProjectSetUpRequest, codebases: readonly Codebase[], actor: Actor): Promise<ProjectToSetUp> {
  if (request.sharedProjectId !== undefined) {
    const projectId = request.sharedProjectId
    const project = sharedProjectCopy(projectId)
    if (!project) throw new Error(NO_SHARED_PROJECT_COPY)
    const stored = codebases.find((codebase) => codebase.project?.projectId === projectId) ?? null
    const base: Codebase = stored ?? { id: ulid(), name: project.name, roots: [], updatedAt: 0, deletedAt: null, project: { projectId } }
    return { stored, base: { ...base, name: project.name, ...(project.badge && { badge: project.badge }) }, repositories: project.repositories }
  }
  const stored = await codebasesFor(actor).get(request.codebaseId ?? '')
  if (!stored || stored.deletedAt !== null) throw new Error('This host has no copy of that project.')
  return { stored, base: stored, repositories: null }
}

export function setUpProject(request: ProjectSetUpRequest, caller: ProjectSetUpCaller, deps: ProjectSetUpDeps): Promise<ProjectSetUpResult> {
  const lockKey = request.sharedProjectId !== undefined ? `shared:${request.sharedProjectId}` : `codebase:${request.codebaseId}`
  return runOneAtATime(`project-set-up:${lockKey}`, () => setUp(request, caller, deps))
}

class ProjectRoots {
  readonly rows: ProjectSetUpRow[] = []

  constructor(readonly roots: CodebaseRoot[], private readonly installationId: string, private readonly codebases: readonly Codebase[], private readonly codebaseId: string) {}

  heldElsewhere(path: string): string | null {
    const root = { installationId: this.installationId, path }
    const holder = rootHeldElsewhere(this.codebases, this.codebaseId, root)
    return holder ? heldElsewhereText(root, holder) : null
  }

  here(repositoryKey: string): CodebaseRoot | undefined {
    return this.roots.find((root) => root.installationId === this.installationId && root.repositoryKey && keyOf(root.repositoryKey) === repositoryKey)
  }

  drop(root: CodebaseRoot): void {
    this.roots.splice(this.roots.indexOf(root), 1)
  }

  row(repository: ProjectRepository, state: ProjectSetUpRow['state'], path: string | null, message: string | null): void {
    this.rows.push({ repositoryKey: repository.repositoryKey, name: repository.name, state, path, message })
  }

  place(repository: ProjectRepository, path: string, state: 'done' | 'skipped'): void {
    const repositoryKey = keyOf(repository.repositoryKey)
    const root: CodebaseRoot = { installationId: this.installationId, path, name: repository.name, repositoryKey }
    const refusal = rootRefusal(this.roots, root)
    if (refusal === 'limit') return this.row(repository, 'warning', path, 'The project has too many folders. Remove a folder, then set up again.')
    if (refusal === 'nested') return this.row(repository, 'skipped', path, ON_THIS_COMPUTER)
    if (refusal === 'duplicate') {
      const index = this.roots.findIndex((existing) => existing.installationId === this.installationId && hostPathKey(existing.path) === hostPathKey(path))
      this.roots[index] = { ...this.roots[index]!, repositoryKey }
    } else {
      this.roots.push(root)
    }
    this.row(repository, state, path, state === 'skipped' ? ON_THIS_COMPUTER : null)
  }
}

interface RepositorySetUp {
  request: ProjectSetUpRequest
  caller: ProjectSetUpCaller
  deps: ProjectSetUpDeps
  codebaseId: string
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
  const { roots, caller, codebaseId } = setUp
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
  try {
    const path = resolve(resolveHomePath(await setUp.deps.prepareCheckout(
      { cloneUrl: `https://${repository.repositoryKey}.git` },
      { principal: caller.actor.principal, deviceId: caller.deviceId ?? getInstallationId() },
      { signal: setUp.signal, onOutput: () => {} },
      'repository',
    )))
    const heldElsewhere = roots.heldElsewhere(path)
    if (heldElsewhere) return roots.row(repository, 'error', path, heldElsewhere)
    roots.place(repository, path, 'done')
    log.info('project_repository_cloned', { codebaseId, repositoryKey, path })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    roots.row(repository, 'error', null, message)
    log.warn('project_repository_clone_failed', { codebaseId, repositoryKey, error: message })
  }
}

async function setUp(request: ProjectSetUpRequest, caller: ProjectSetUpCaller, deps: ProjectSetUpDeps): Promise<ProjectSetUpResult> {
  const { actor } = caller
  const installationId = getInstallationId()
  const codebases = await codebasesFor(actor).list()
  const { stored, base, repositories: sharedRepositories } = await projectToSetUp(request, codebases, actor)
  const roots = new ProjectRoots(await withKnownKeys(base.roots, installationId), installationId, codebases, base.id)
  const signal = caller.signal ?? new AbortController().signal
  const finder = new CheckoutFinder(roots, deps.folderList)
  for (const repository of sharedRepositories ?? localRepositories({ ...base, roots: roots.roots })) {
    await setUpRepository(repository, { request, caller, deps, codebaseId: base.id, roots, finder, signal })
  }
  const codebase = await saved({ ...base, roots: roots.roots }, stored, actor)
  const script = codebase ? await scriptOf(codebase, installationId, signal) : null
  const { rows } = roots
  const count = (state: ProjectSetUpRow['state']) => rows.filter((row) => row.state === state).length
  log.info('project_set_up', {
    codebaseId: base.id,
    sharedProjectId: request.sharedProjectId,
    saved: !!codebase,
    done: count('done'),
    skipped: count('skipped'),
    warnings: count('warning'),
    errors: count('error'),
    script: script?.state ?? null,
  })
  return { codebaseId: base.id, rows, script }
}

async function scriptOf(codebase: Codebase, installationId: string, signal: AbortSignal): Promise<ProjectSetUpResult['script']> {
  if (!projectSetupScriptOf(codebase)) return null
  const folder = codebase.roots.find((root) => root.installationId === installationId)?.path
  return folder ? runProjectSetupScript(codebase, folder, { signal }) : { state: 'skipped', output: '' }
}

function sameRoot(a: CodebaseRoot, b: CodebaseRoot | undefined): boolean {
  return !!b && a.installationId === b.installationId && a.path === b.path && a.name === b.name && a.container === b.container && a.repositoryKey === b.repositoryKey
}

async function saved(next: Codebase, stored: Codebase | null, actor: Actor): Promise<Codebase | null> {
  if (next.roots.length === 0) return stored
  const isSame = stored
    && stored.name === next.name
    && JSON.stringify(stored.badge) === JSON.stringify(next.badge)
    && next.roots.length === stored.roots.length
    && next.roots.every((root, index) => sameRoot(root, stored.roots[index]))
  if (isSame) return stored
  const written: Codebase = { ...next, updatedAt: nextUpdatedAt(stored ?? undefined, Date.now()) }
  const kept = await codebasesFor(actor).save(written)
  if (kept.updatedAt !== written.updatedAt) log.warn('project_set_up_record_not_newest', { codebaseId: next.id })
  return kept
}
