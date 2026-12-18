import type { HostReadiness } from '@solus/client-core/host-readiness'
import { keepEqual, sameItems } from '@solus/client-core/keep-equal'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { SharedProjectDirectory } from '@solus/contracts/shared-projects'
import type { ProjectBadge } from '@solus/contracts/project-badge'
import type { Permission } from '@solus/contracts/permissions'
import { isContainerScan } from '@solus/contracts/projects'
import type { HostReadiness as HostSetupFacts, SetupAdoptProjectResult } from '@solus/contracts/types'
import { HostQuery, shownValue } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import { normalizeProjectPathForComparison } from '../../lib/shared/path'
import { projectContext } from '../conversation/lib/ipc-context'
import type { HostConnection } from '../hosts/host-connections'
import type { SolusFolderShell, ThreadDirectory } from '../threads/thread-directory'
import type { HostRows } from '../workspace/host-rows'
import type { Projects } from './projects'

export interface SetupHost {
  readonly hostId: string
  readonly label: string
  readonly readiness: HostReadiness
  readonly platform: string
  readonly projectsRoot: string | null
  readonly canPublish: boolean
}

export interface HostFolder {
  readonly name: string
  readonly fullPath: string
}

export interface AddedFolder {
  readonly path: string
  readonly folderName: string
}

export interface ProjectSetupDeps {
  connectionFor: (hostId: string) => HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope: () => string
  may: (hostId: string, permission: Permission) => boolean
  organizationId: () => string | null
  hostRows: Pick<HostRows, 'rows' | 'changes'>
  threads: Pick<ThreadDirectory, 'folders' | 'load'>
  projects: Pick<Projects, 'load' | 'addRoot' | 'create'>
}

export function folderAt(folders: readonly SolusFolderShell[], hostId: string, path: string): SolusFolderShell | null {
  const wanted = normalizeProjectPathForComparison(path)
  if (wanted.length === 0) return null
  return folders.find((shell) => shell.hostId === hostId && normalizeProjectPathForComparison(shell.folder.path) === wanted) ?? null
}

export class ProjectSetup {
  readonly changes = new Listeners()
  readonly sharedDirectory: HostQuery<string, SharedProjectDirectory>
  readonly hostFacts: HostQuery<null, HostSetupFacts>
  readonly folderListings: HostQuery<{ readonly path: string }, readonly HostFolder[]>
  private shown: readonly SetupHost[] = []
  private byId = new Map<string, SetupHost>()
  private watchers = 0
  private readonly watchedFacts = new Map<string, () => void>()

  constructor(private readonly deps: ProjectSetupDeps) {
    const { connectionFor, connectionChanges, scope } = deps
    this.sharedDirectory = new HostQuery<string, SharedProjectDirectory>({
      connectionFor,
      connectionChanges,
      scope,
      follow: (connection, changed) => connection.events.subscribe('sharedProjects.changed', () => changed()),
      read: (connection, organizationId) => {
        if (organizationId !== deps.organizationId() || !deps.may(connection.hostId, 'host.use')) throw new Error('The project host is unavailable.')
        return connection.api.sharedProjectDirectory(organizationId)
      },
    })
    this.hostFacts = new HostQuery({
      connectionFor,
      connectionChanges,
      scope,
      read: (connection) => connection.api.setupHostReadiness(),
    })
    this.folderListings = new HostQuery<{ readonly path: string }, readonly HostFolder[]>({
      connectionFor,
      connectionChanges,
      scope,
      staleTimeMs: 0,
      idleMs: 5_000,
      read: async (connection, { path }) => {
        if (!deps.may(connection.hostId, 'host.files.read')) throw new Error('This connection cannot browse host folders.')
        if (!deps.may(connection.hostId, 'host.use')) throw new Error('The project host is unavailable.')
        const result = await connection.api.listDirectory(path, true)
        if (result.error) throw new Error(result.error)
        return result.entries.filter((entry) => entry.isDir).map((entry) => ({ name: entry.name, fullPath: entry.path }))
      },
    })
    deps.hostRows.changes.subscribe(() => {
      this.followFacts()
      this.followHosts()
    })
    connectionChanges.subscribe(() => this.followHosts())
    this.hostFacts.changes.subscribe(() => this.followHosts())
    this.followHosts()
  }

  hosts = (): readonly SetupHost[] => this.shown

  watchHosts = (): (() => void) => {
    this.watchers += 1
    this.followFacts()
    return () => {
      this.watchers -= 1
      this.followFacts()
    }
  }

  async addFolder(hostId: string, path: string): Promise<AddedFolder | null> {
    const api = this.apiOf(hostId)
    const directory = await api.listDirectory(path)
    if (directory.error) throw new Error(directory.error)
    const existing = this.addedFolder(hostId, directory.currentPath)
    if (existing) return existing
    await api.trackRecentProject(directory.currentPath)
    const scan = await api.projectScanFolder(directory.currentPath)
    await Promise.all([this.deps.threads.load(hostId), this.deps.projects.load(hostId)])
    if (isContainerScan(scan)) return { path: scan.path, folderName: hostPathBaseName(scan.path) || scan.path }
    return this.addedFolder(hostId, directory.currentPath)
  }

  async addProjectFolder(hostId: string, projectId: string, path: string): Promise<void> {
    this.requireProjectChanges(hostId)
    await this.deps.projects.addRoot(projectId, { hostId, path })
  }

  async makeProject(hostId: string, name: string, folders: readonly [string, string]): Promise<void> {
    this.requireProjectChanges(hostId)
    await this.deps.projects.create(name, folders.map((path) => ({ hostId, path })))
  }

  async clone(hostId: string, cloneUrl: string, path: string): Promise<SetupAdoptProjectResult> {
    const api = this.apiOf(hostId)
    const existing = folderAt(this.deps.threads.folders(), hostId, path)
    const project = existing
      ? await api.setupAdoptProject({ cloneUrl, path: existing.folder.path })
      : await api.setupCloneProject({ cloneUrl, destination: path })
    await this.deps.threads.load(hostId)
    return project
  }

  async create(hostId: string, name: string, options: { publish: boolean; parent: string; badge?: ProjectBadge }): Promise<{ project: SetupAdoptProjectResult; warnings: string[] }> {
    const api = this.apiOf(hostId)
    const scope = this.deps.scope()
    const organizationId = this.deps.organizationId()
    const project = await api.setupCreateProject({ name, parent: options.parent })
    const warnings: string[] = []
    const ensureCurrent = () => {
      if (scope !== this.deps.scope() || organizationId !== this.deps.organizationId() || this.apiOf(hostId) !== api) {
        throw new Error('The connection changed after the folder was created.')
      }
    }
    ensureCurrent()
    if (options.publish) {
      try {
        const result = await api.githubPublishRepository(projectContext(project.path, organizationId), { name, private: true, protocol: 'https' })
        for (const step of [result.repository, result.remote, result.push]) {
          if (step.status === 'failed') throw new Error(step.error)
        }
      } catch (cause) {
        warnings.push(cause instanceof Error ? cause.message : String(cause))
      }
    }
    ensureCurrent()
    try {
      await this.deps.projects.load(hostId)
      ensureCurrent()
      await this.deps.projects.create(name, [{ hostId, path: project.path }], options.badge)
    } catch (cause) {
      warnings.push(`Could not save the project. ${cause instanceof Error ? cause.message : String(cause)}`)
    }
    ensureCurrent()
    await this.deps.threads.load(hostId)
    return { project, warnings }
  }

  forgetHost(hostId: string): void {
    this.sharedDirectory.forgetHost(hostId)
    this.hostFacts.forgetHost(hostId)
    this.folderListings.forgetHost(hostId)
  }

  forgetScope(): void {
    this.sharedDirectory.forgetScope()
    this.hostFacts.forgetScope()
    this.folderListings.forgetScope()
  }

  private apiOf(hostId: string): HostConnection['api'] {
    const connection = this.deps.connectionFor(hostId)
    if (!connection || !this.deps.may(hostId, 'host.use')) throw new Error('The project host is unavailable.')
    return connection.api
  }

  private requireProjectChanges(hostId: string): void {
    if (!this.deps.may(hostId, 'host.use')) throw new Error('This connection cannot change projects on this host.')
  }

  private addedFolder(hostId: string, path: string): AddedFolder | null {
    const shell = folderAt(this.deps.threads.folders(), hostId, path)
    return shell ? { path: shell.folder.path, folderName: shell.folder.folderName } : null
  }

  private followFacts(): void {
    const ready = new Set<string>()
    if (this.watchers > 0) {
      for (const row of this.deps.hostRows.rows()) {
        if (row.readiness === 'ready') ready.add(row.hostId)
      }
    }
    for (const [hostId, stop] of Array.from(this.watchedFacts)) {
      if (ready.has(hostId)) continue
      this.watchedFacts.delete(hostId)
      stop()
    }
    for (const hostId of ready) {
      if (this.watchedFacts.has(hostId)) continue
      this.watchedFacts.set(hostId, this.hostFacts.subscribe(this.hostFacts.key(hostId, null), () => {}))
    }
  }

  private followHosts(): void {
    const next = [...this.deps.hostRows.rows()]
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((row) => {
        const facts = row.readiness === 'ready' ? shownValue(this.hostFacts.stateOf(this.hostFacts.key(row.hostId, null))) : null
        const host: SetupHost = {
          hostId: row.hostId,
          label: row.label,
          readiness: row.readiness,
          platform: facts?.platform ?? '',
          projectsRoot: facts?.projectsRoot ?? null,
          canPublish: facts !== null && (facts.github.solusToken || facts.github.ghAuthenticated) && this.deps.may(row.hostId, 'host.git.write'),
        }
        const held = this.byId.get(row.hostId)
        return held ? keepEqual(host, held) : host
      })
    if (sameItems(next, this.shown)) return
    this.shown = next
    this.byId = new Map(next.map((host) => [host.hostId, host]))
    this.changes.notify()
  }
}
