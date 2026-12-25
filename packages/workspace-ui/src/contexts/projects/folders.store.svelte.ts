import type { Place, FolderEntry, RecentProject } from '@solus/contracts/types'
import { isChat } from '@solus/contracts/chat'
import { serverConnections } from '@solus/client-core/server-connections'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import type { HostApi } from '@solus/client-core/host-api'
import { SvelteMap } from 'svelte/reactivity'
import { z } from 'zod'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { localProjectParts, projectKeyOf } from '@solus/client-core/project-identity'
import {
  groupLogicalProjects,
  logicalProjectKeyFor,
  normalizeProjectRoot,
  representativeCheckout,
  type LogicalProject,
  type ProjectCatalogEntry,
  type ProjectRef,
} from './project-catalog'
import { projectDirLabel } from '../../lib/paths'
import { hostPathKey } from '@solus/contracts/host-path'
import { isContainerRootOnClient } from '../projects/project-rules'

const STORAGE_KEY = 'solus-host-projects'

const projectEntrySchema = z.object({
  key: z.string(),
  path: z.string(),
  folderName: z.string(),
  addedAt: z.string(),
  lastUsedAt: z.string(),
  repositoryKey: z.string().nullable(),
  isMissing: z.boolean().optional(),
})
const storedListsSchema = z.object({
  version: z.literal(1),
  hosts: z.array(z.object({ serverId: z.string(), projects: z.array(projectEntrySchema) })),
})

export interface StoredHostList {
  serverId: string
  projects: FolderEntry[]
}

function loadStoredLists(): StoredHostList[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = storedListsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data.hosts : []
  } catch {
    return []
  }
}

function checkoutOf(serverId: string, project: FolderEntry): ProjectCatalogEntry {
  return {
    serverId,
    projectRoot: project.path,
    label: project.folderName,
    lastSeenAt: Date.parse(project.lastUsedAt) || Date.parse(project.addedAt) || 0,
    repositoryKey: project.repositoryKey,
    ...project.isMissing && { isMissing: true },
  }
}

type FetchRecentProjects = (serverId: string) => Promise<RecentProject[]>

export interface UntrackHosts {
  isConnected(serverId: string): boolean
  untrackProject(serverId: string, path: string): Promise<void>
}

const liveUntrackHosts: UntrackHosts = {
  isConnected: (serverId) => serverConnections.readinessFor(serverId).readiness === 'ready',
  untrackProject: (serverId, path) => serverConnections.apiFor(serverId).untrackProject(path),
}

type IsContainerRoot = (folder: Place) => boolean

function parentHostPathKey(key: string): string | null {
  if (key.endsWith('/')) return null
  const at = key.lastIndexOf('/')
  if (at < 0) return null
  const parent = key.slice(0, at + 1)
  return parent === '/' || /^[a-z]:\/$/i.test(parent) ? parent : parent.slice(0, -1) || null
}

async function fetchHostRecentProjects(serverId: string): Promise<RecentProject[]> {
  if (!serverConnections.localServerId() && serverId === LOCAL_SERVER_ID) return []
  return serverConnections.withTemporaryConnection(serverId, (api) => api.listRecentProjects())
}

export class FoldersStore {
  private readonly projectsByHost = new SvelteMap<string, FolderEntry[]>()
  private readonly projectsLoadedByHost = new SvelteMap<string, boolean>()
  private readonly projectsLoadingByHost = new SvelteMap<string, boolean>()
  private readonly projectLoadsByHost = new Map<string, Promise<FolderEntry[]>>()
  private saveTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    stored: StoredHostList[] = loadStoredLists(),
    private readonly fetchRecentProjects: FetchRecentProjects = fetchHostRecentProjects,
    private readonly untrackHosts: UntrackHosts = liveUntrackHosts,
    private readonly isContainerRoot: IsContainerRoot = isContainerRootOnClient,
  ) {
    for (const host of stored) this.projectsByHost.set(host.serverId, host.projects)
  }

  readonly entries: ProjectCatalogEntry[] = $derived.by(() => {
    const entries: ProjectCatalogEntry[] = []
    for (const serverId of this.projectsByHost.keys()) {
      for (const project of this.projectsFor(serverId)) entries.push(checkoutOf(serverId, project))
    }
    return entries.sort((a, b) => b.lastSeenAt - a.lastSeenAt)
  })

  /** Folders that are not on disk now. No picker offers them; the Projects page lists them so that a person can remove them. */
  readonly missingProjects: LogicalProject[] = $derived.by(() => {
    const missing: ProjectCatalogEntry[] = []
    for (const serverId of this.projectsByHost.keys()) {
      for (const project of this.listedFor(serverId)) {
        if (project.isMissing && !this.isContainerRoot({ serverId, path: project.path })) missing.push(checkoutOf(serverId, project))
      }
    }
    return groupLogicalProjects(missing)
  })

  private readonly groupedProjects: LogicalProject[] = $derived(groupLogicalProjects(this.entries))

  private readonly checkoutsByProject: Map<string, ProjectCatalogEntry[]> = $derived(
    new Map(this.groupedProjects.map((project) => [project.key, project.checkouts])),
  )

  private readonly listedByPathKey: Map<string, Map<string, FolderEntry>> = $derived.by(() => {
    const index = new Map<string, Map<string, FolderEntry>>()
    for (const [serverId, projects] of this.projectsByHost) {
      const byPathKey = new Map<string, FolderEntry>()
      for (const project of projects) {
        if (project.isMissing) continue
        const key = hostPathKey(project.path)
        if (!byPathKey.has(key)) byPathKey.set(key, project)
      }
      index.set(serverId, byPathKey)
    }
    return index
  })

  logicalProjects(): LogicalProject[] {
    return this.groupedProjects
  }

  private checkoutHolding(serverId: string, path: string): ProjectCatalogEntry | null {
    const byPathKey = this.listedByPathKey.get(serverId)
    if (!byPathKey?.size) return null
    for (let key: string | null = hostPathKey(normalizeProjectRoot(path)); key; key = parentHostPathKey(key)) {
      const project = byPathKey.get(key)
      if (project) return checkoutOf(serverId, project)
    }
    return null
  }

  projectKeyFor(serverId: string, path: string, repositoryKey?: string | null): string {
    const checkout = this.checkoutHolding(serverId, path)
    return checkout ? logicalProjectKeyFor(checkout) : projectKeyOf({ serverId, path: normalizeProjectRoot(path), repositoryKey })
  }

  repositoryKeyFor(serverId: string, path: string): string | null {
    return this.checkoutHolding(serverId, path)?.repositoryKey ?? null
  }

  listedRepositoryKey(serverId: string, path: string): string | null {
    return this.listedByPathKey.get(serverId)?.get(hostPathKey(path))?.repositoryKey ?? null
  }

  checkoutsOf(projectKey: string): ProjectCatalogEntry[] {
    return this.checkoutsByProject.get(projectKey) ?? []
  }

  checkoutFor(projectKey: string): ProjectRef | null {
    const listed = representativeCheckout(
      { checkouts: this.checkoutsOf(projectKey) },
      (serverId) => serverConnections.readinessFor(serverId).readiness === 'ready',
    )
    if (listed) return listed
    const local = localProjectParts(projectKey)
    return local ? { serverId: local.serverId, projectRoot: local.path } : null
  }

  listen(isExecutionHost: (serverId: string) => boolean): () => void {
    const load = (serverId: string) => {
      if (!isExecutionHost(serverId)) return
      void this.loadProjectsFor(serverId, serverConnections.apiFor(serverId), { force: true })
    }
    for (const serverId of serverConnections.serverIds()) load(serverId)
    const unsubStatus = serverConnections.onReadinessChange((serverId, status) => {
      if (status === 'ready') load(serverConnections.resolveId(serverId))
    })
    const unsubChanged = subscribeAllHosts('folders.changed', (serverId) => load(serverId))
    return () => {
      unsubStatus()
      unsubChanged()
    }
  }

  projectsFor(serverId: string): FolderEntry[] {
    return this.listedFor(serverId).filter((project) => !project.isMissing && !this.isContainerRoot({ serverId, path: project.path }))
  }

  private listedFor(serverId: string): FolderEntry[] {
    return this.projectsByHost.get(serverId) ?? []
  }

  projectsLoadedFor(serverId: string): boolean {
    return this.projectsLoadedByHost.get(serverId) === true
  }

  projectsLoadingFor(serverId: string): boolean {
    return this.projectsLoadingByHost.get(serverId) === true
  }

  async loadProjectsFor(
    serverId: string,
    api: Pick<HostApi, 'listFolders'>,
    opts: { force?: boolean } = {},
  ): Promise<FolderEntry[]> {
    if (this.projectsLoadedFor(serverId) && !opts.force) return this.projectsFor(serverId)
    const pending = this.projectLoadsByHost.get(serverId)
    if (pending && !opts.force) return pending

    this.projectsLoadingByHost.set(serverId, true)
    const promise = api.listFolders({ includeMissing: true })
      .then((projects) => {
        if (this.projectLoadsByHost.get(serverId) !== promise) return this.projectsFor(serverId)
        this.setProjects(serverId, projects)
        this.projectsLoadedByHost.set(serverId, true)
        return projects.filter((project) => !project.isMissing)
      })
      .catch(() => this.projectsFor(serverId))
      .finally(() => {
        if (this.projectLoadsByHost.get(serverId) !== promise) return
        this.projectLoadsByHost.delete(serverId)
        this.projectsLoadingByHost.set(serverId, false)
      })
    this.projectLoadsByHost.set(serverId, promise)
    return promise
  }

  addProject(
    serverId: string,
    api: Pick<HostApi, 'trackRecentProject' | 'listFolders'>,
    path: string,
  ): ProjectRef | null {
    const projectRoot = normalizeProjectRoot(path)
    if (!serverId || !projectRoot || projectRoot === '~') return null
    const now = new Date().toISOString()
    this.setProjects(serverId, [
      { key: '', path: projectRoot, folderName: projectDirLabel(projectRoot), addedAt: now, lastUsedAt: now, repositoryKey: null },
      ...this.listedFor(serverId).filter((project) => project.path !== projectRoot),
    ])
    void api.trackRecentProject(projectRoot)
      .catch(() => {})
      .then(() => this.loadProjectsFor(serverId, api, { force: true }))
      .then(() => this.invalidateRecentProjects(serverId))
    return { serverId, projectRoot }
  }

  async removeProject(projectKey: string): Promise<void> {
    const missing = this.missingProjects.find((project) => project.key === projectKey)?.checkouts ?? []
    await Promise.all([...this.checkoutsOf(projectKey), ...missing].map(async (checkout) => {
      if (!this.untrackHosts.isConnected(checkout.serverId)) return
      try {
        await this.untrackHosts.untrackProject(checkout.serverId, checkout.projectRoot)
      } catch {
        return
      }
      this.setProjects(checkout.serverId, this.listedFor(checkout.serverId).filter((project) => project.path !== checkout.projectRoot))
    }))
  }

  hostIds(): string[] {
    return [...this.projectsByHost.keys()]
  }

  forgetHost(serverId: string): void {
    if (!this.projectsByHost.delete(serverId)) return
    this.projectsLoadedByHost.delete(serverId)
    this.scheduleSave()
  }

  private setProjects(serverId: string, projects: FolderEntry[]): void {
    this.projectsByHost.set(serverId, projects)
    this.scheduleSave()
  }

  private scheduleSave(): void {
    if (!this.saveTimer) this.saveTimer = setTimeout(() => this.flush(), 400)
  }

  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    try {
      const hosts: StoredHostList[] = [...this.projectsByHost].map(([serverId, projects]) => ({ serverId, projects }))
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, hosts }))
    } catch {}
  }

  private readonly recentByHost = new SvelteMap<string, RecentProject[]>()
  private readonly recentExpiresAt = new Map<string, number>()
  private readonly recentLoads = new Map<string, Promise<RecentProject[]>>()
  private readonly recentLoading = new SvelteMap<string, boolean>()

  recentProjectsFor(serverId: string): RecentProject[] {
    return (this.recentByHost.get(serverId) ?? []).filter((project) => !this.isContainerRoot({ serverId, path: project.path }))
  }

  recentProjectsLoadingFor(serverId: string): boolean {
    return this.recentLoading.get(serverId) === true
  }

  async loadRecentProjects(serverId: string, opts: { force?: boolean } = {}): Promise<RecentProject[]> {
    if (!opts.force && (this.recentExpiresAt.get(serverId) ?? 0) > Date.now()) {
      return this.recentProjectsFor(serverId)
    }
    const pending = this.recentLoads.get(serverId)
    if (pending && !opts.force) return pending

    this.recentLoading.set(serverId, true)
    const promise = Promise.resolve()
      .then(() => this.fetchRecentProjects(serverId))
      .then((projects) => {
        if (this.recentLoads.get(serverId) !== promise) return this.recentProjectsFor(serverId)
        this.recentByHost.set(serverId, projects)
        this.recentExpiresAt.set(serverId, Date.now() + 30_000)
        return projects
      })
      .catch(() => this.recentProjectsFor(serverId))
      .finally(() => {
        if (this.recentLoads.get(serverId) !== promise) return
        this.recentLoads.delete(serverId)
        this.recentLoading.set(serverId, false)
      })
    this.recentLoads.set(serverId, promise)
    return promise
  }

  invalidateRecentProjects(serverId?: string): void {
    const hosts = serverId ? [serverId] : new Set([...this.recentByHost.keys(), ...this.recentLoads.keys()])
    for (const host of hosts) {
      this.recentExpiresAt.delete(host)
      this.recentLoads.delete(host)
      this.recentLoading.set(host, false)
      void this.loadRecentProjects(host, { force: true })
    }
  }
}

export const foldersStore = new FoldersStore()

export const CHATS_GROUP_KEY = 'solus:chats'

export function groupKeyFor(serverId: string, projectKey: string, repositoryKey?: string | null): string {
  if (isChat(projectKey)) return CHATS_GROUP_KEY
  return projectKey === '~' ? projectKey : foldersStore.projectKeyFor(serverId, projectKey, repositoryKey)
}
