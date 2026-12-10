import { createSubscriber, SvelteMap } from 'svelte/reactivity'
import type {
  Project,
  ProjectFolderScan,
  ProjectFolderSuggestion,
  ProjectMemberFolder,
  ProjectRoot,
} from '@solus/contracts/projects'
import { hasEnoughFolders } from '@solus/contracts/projects'
import type { ProjectBadge } from '@solus/contracts/project-badge'
import type { ProjectDetails } from '@solus/contracts/shared-projects'
import { hostPathKey } from '@solus/contracts/host-path'
import type { Place } from '@solus/contracts/types'
import {
  ProjectRootRefused,
  projectsHolding,
  foldersOfGoneHosts,
  hostRootsKey,
  isContainerRoot,
  isLiveProject,
  liveProjects,
  mergeProjects,
  NEW_PROJECT_NEEDS_FOLDERS,
  newRootHeldElsewhere,
  nextUpdatedAt,
  rootFor,
  rootHostIds,
  rootRefusal,
  sameRoots,
  suggestionsByRoot,
  withoutGoneHosts,
} from '@solus/client-core/projects'
import { withNamedRepositories } from '@solus/client-core/project-folders'
import { liveProjectHostAccess, type ProjectHostAccess, type ProjectMachine } from './project-host-access'

export type ProjectHostStatus = 'loading' | 'ready' | 'unavailable'

export interface ProjectHost extends ProjectMachine {
  status: ProjectHostStatus | null
}

export interface ProjectRootMembers {
  root: ProjectRoot
  member: ProjectMemberFolder | null
  found: ProjectMemberFolder[]
  suggestions: ProjectFolderSuggestion[]
}

export type ProjectHostPresence = 'ready' | 'away' | 'unknown'

export interface ProjectHostFolders {
  hostId: string
  serverId: string | null
  label: string | null
  presence: ProjectHostPresence
  state: 'idle' | 'loading' | 'ready' | 'error'
  isStale: boolean
  error: string | null
  roots: ProjectRootMembers[]
}

interface MemberRead {
  members: ProjectMemberFolder[]
  suggestions: Map<string, ProjectFolderSuggestion[]>
  state: 'loading' | 'ready' | 'error'
  isStale: boolean
  hasAnswer: boolean
  error: string | null
  rootsKey: string
}

interface MemberReading {
  rootsKey: string
  finished: Promise<void>
}

interface PendingSend {
  promise: Promise<void>
  isSettled: boolean
}

const NOT_READ: MemberRead = { members: [], suggestions: new Map(), state: 'loading', isStale: false, hasAnswer: false, error: null, rootsKey: '' }

function memberReadKey(projectId: string, serverId: string): string {
  return `${projectId}\n${serverId}`
}

function requiredName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('A project needs a name.')
  return trimmed
}

export class ProjectCopies {
  private readonly newest = new SvelteMap<string, Project>()
  private readonly hostStatus = new SvelteMap<string, ProjectHostStatus>()
  private readonly memberReads = new SvelteMap<string, MemberRead>()
  private readonly copiesByHost = new Map<string, Project[]>()
  private readonly listReads = new Map<string, Promise<Project[]>>()
  private readonly sends = new Map<string, PendingSend>()
  private readonly memberReadings = new Map<string, MemberReading>()
  private readonly membersFollowed = new Set<string>()
  private readonly memberFollowers = new Map<string, () => void>()
  private watchCount = 0
  private stopWatching: (() => void) | null = null

  constructor(
    private readonly access: ProjectHostAccess = liveProjectHostAccess,
    private readonly now: () => number = Date.now,
  ) {}

  watch(): () => void {
    if (this.watchCount++ === 0) {
      const stopChanged = this.access.onProjectsChanged((serverId) => {
        if (this.hostStatus.has(serverId)) void this.loadHost(serverId)
      })
      const stopReadiness = this.access.onReadinessChange((serverId, isReady) => {
        if (isReady) void this.loadHost(serverId)
        else this.forgetHost(serverId)
      })
      this.stopWatching = () => { stopChanged(); stopReadiness() }
      for (const machine of this.access.machines()) {
        if (machine.isReady) void this.loadHost(machine.serverId)
      }
    }
    return () => {
      if (--this.watchCount > 0) return
      this.stopWatching?.()
      this.stopWatching = null
    }
  }

  get hosts(): ProjectHost[] {
    return this.access.machines().map((machine) => ({ ...machine, status: this.hostStatus.get(machine.serverId) ?? null }))
  }

  hostOf(hostId: string): ProjectHost | null {
    const hosts = this.hosts
    const resolvedId = this.access.resolveId(hostId)
    return hosts.find((host) => host.hostId === hostId)
      ?? hosts.find((host) => host.serverId === resolvedId)
      ?? null
  }

  get projects(): Project[] {
    return liveProjects([...this.newest.values()].map((project) => withoutGoneHosts(project, this.access.isGone)))
  }

  projectOf(projectId: string): Project | undefined {
    const stored = this.newest.get(projectId)
    const project = stored && withoutGoneHosts(stored, this.access.isGone)
    return project && isLiveProject(project) ? project : undefined
  }

  isDeleted(projectId: string): boolean {
    const project = this.newest.get(projectId)
    return !!project && project.deletedAt !== null
  }

  projectsOfFolder(folder: Place): Project[] {
    const hostId = this.hostIdOf(folder.serverId)
    return hostId ? projectsHolding(this.projects, { hostId, path: folder.path }) : []
  }

  isContainerRoot(folder: Place): boolean {
    const hostId = this.hostIdOf(folder.serverId)
    return !!hostId && isContainerRoot(this.projects, { hostId, path: folder.path })
  }

  membersOf(projectId: string): ProjectHostFolders[] {
    this.followMembers(projectId)
    const project = this.projectOf(projectId)
    if (!project) return []
    return rootHostIds(project).map((hostId) => {
      const host = this.hostOf(hostId)
      const read = host ? this.memberReads.get(memberReadKey(projectId, host.serverId)) : undefined
      const roots = project.roots.filter((root) => root.hostId === hostId)
      const rootKeys = new Set(roots.map((root) => hostPathKey(root.path)))
      return {
        hostId,
        serverId: host?.serverId ?? null,
        label: host?.label ?? null,
        presence: !host ? 'unknown' : host.isReady ? 'ready' : 'away',
        state: read?.state ?? 'idle',
        isStale: !!read?.hasAnswer && (read.isStale || !host?.isReady),
        error: read?.error ?? null,
        roots: roots.map((root) => {
          const rootKey = hostPathKey(root.path)
          const inRoot = (read?.members ?? []).filter((member) => hostPathKey(member.rootPath) === rootKey)
          return {
            root,
            member: inRoot.find((member) => !member.discovered) ?? null,
            found: inRoot.filter((member) => member.discovered),
            suggestions: (read?.suggestions.get(rootKey) ?? []).filter((suggestion) => !rootKeys.has(hostPathKey(suggestion.path))),
          }
        }),
      }
    })
  }

  protected async loadHost(serverId: string): Promise<void> {
    if (!this.access.machines().some((machine) => machine.serverId === serverId)) return
    if (!this.hostStatus.has(serverId)) this.hostStatus.set(serverId, 'loading')
    const read = Promise.resolve().then(() => this.access.api(serverId).projectList({ includeDeleted: true }))
    this.listReads.set(serverId, read)
    try {
      const copies = await read
      if (this.listReads.get(serverId) !== read || !this.hostStatus.has(serverId)) return
      this.copiesByHost.set(serverId, copies)
      this.forgetSettledSends(serverId)
      this.hostStatus.set(serverId, 'ready')
      this.sync()
      this.readFollowedMembers(serverId)
    } catch (error) {
      if (this.listReads.get(serverId) !== read) return
      console.error('project list host load failed', serverId, error)
      if (this.hostStatus.has(serverId)) this.hostStatus.set(serverId, 'unavailable')
    } finally {
      if (this.listReads.get(serverId) === read) this.listReads.delete(serverId)
    }
  }

  scanFolder(folder: Place): Promise<ProjectFolderScan> {
    return this.access.api(folder.serverId).projectScanFolder(folder.path)
  }

  protected async createCopy(draft: { id?: string; name: string; badge: ProjectBadge | undefined; roots: readonly ProjectRoot[]; details: ProjectDetails }): Promise<Project> {
    const name = requiredName(draft.name)
    const roots: ProjectRoot[] = []
    for (const root of draft.roots) {
      const refusal = rootRefusal(roots, root)
      if (refusal) throw new ProjectRootRefused(refusal)
      roots.push(root)
    }
    if (!hasEnoughFolders({ roots, details: draft.details })) throw new Error(NEW_PROJECT_NEEDS_FOLDERS)
    const next: Project = { id: draft.id ?? crypto.randomUUID(), name, roots, updatedAt: this.now(), deletedAt: null, details: draft.details }
    if (draft.badge) next.badge = draft.badge
    this.assertFoldersFree(next, undefined)
    return this.commit(next)
  }

  protected async saveCopy(projectId: string, change: { name?: string | undefined; badge?: ProjectBadge | null | undefined; roots?: readonly ProjectRoot[]; details?: ProjectDetails }): Promise<Project> {
    const current = this.requiredProject(projectId)
    const { badge: _badge, ...rest } = current
    const next: Project = { ...rest, updatedAt: nextUpdatedAt(current, this.now()) }
    if (change.name !== undefined) next.name = requiredName(change.name)
    const badge = change.badge === undefined ? current.badge : change.badge ?? undefined
    if (badge) next.badge = badge
    if (change.roots) {
      if (!hasEnoughFolders({ roots: change.roots, details: change.details ?? current.details })) throw new ProjectRootRefused('too-few')
      next.roots = [...change.roots]
    }
    if (change.details) next.details = change.details
    this.assertFoldersFree(next, current)
    const saved = await this.commit(next)
    if (change.roots) this.readChangedMembers(saved)
    return saved
  }

  async addRoot(projectId: string, choice: Place): Promise<Project> {
    this.requiredProject(projectId)
    const root = await this.scannedRoot(choice)
    const current = this.requiredProject(projectId)
    const refusal = rootRefusal(current.roots, root)
    if (refusal) throw new ProjectRootRefused(refusal)
    const next: Project = { ...current, roots: [...current.roots, root], updatedAt: nextUpdatedAt(current, this.now()) }
    this.assertFoldersFree(next, current)
    const saved = await this.commit(next)
    this.readChangedMembers(saved)
    return saved
  }

  protected async deleteCopy(projectId: string): Promise<void> {
    const current = this.requiredProject(projectId)
    const deletedAt = nextUpdatedAt(current, this.now())
    await this.commit({ ...current, updatedAt: deletedAt, deletedAt })
    for (const key of this.memberReads.keys()) {
      if (key.startsWith(`${projectId}\n`)) this.dropMemberRead(key)
    }
  }

  private followMembers(projectId: string): void {
    let follow = this.memberFollowers.get(projectId)
    if (!follow) {
      follow = createSubscriber(() => {
        this.membersFollowed.add(projectId)
        void this.refreshMembers(projectId)
        return () => { this.membersFollowed.delete(projectId) }
      })
      this.memberFollowers.set(projectId, follow)
    }
    follow()
  }

  async refreshMembers(projectId: string): Promise<void> {
    const project = this.projectOf(projectId)
    if (!project) return
    await Promise.all(this.readyHostsOf(project).map((host) => this.readMembers(project, host)))
  }

  private hostIdOf(serverId: string): string | null {
    return this.access.machines().find((machine) => machine.serverId === serverId)?.hostId ?? null
  }

  private requiredProject(projectId: string): Project {
    const project = this.projectOf(projectId)
    if (!project) throw new Error('This project does not exist.')
    return project
  }

  private assertFoldersFree(next: Project, current: Project | undefined): void {
    const refusal = newRootHeldElsewhere(this.projects, next, current)
    if (refusal) throw new Error(refusal)
  }

  private async scannedRoot(choice: Place): Promise<ProjectRoot> {
    const hostId = this.hostIdOf(choice.serverId)
    if (!hostId) throw new Error('This host is not ready. Wait until it is connected, then try again.')
    const scan = await this.access.api(choice.serverId).projectScanFolder(choice.path)
    if (scan.state === 'missing') throw new ProjectRootRefused('missing')
    return rootFor(hostId, scan)
  }

  private async commit(change: Project): Promise<Project> {
    const next = withNamedRepositories({ ...change, roots: [...change.roots, ...foldersOfGoneHosts(this.newest.get(change.id), this.access.isGone)] })
    const readyHostIds = [...this.hostStatus].filter(([, status]) => status === 'ready').map(([serverId]) => serverId)
    if (readyHostIds.length === 0) throw new Error('No host is ready. Connect a host, then try again.')
    const previous = this.newest.get(next.id)
    this.newest.set(next.id, next)
    const results = await Promise.allSettled(readyHostIds.map((serverId) => this.send(serverId, next)))
    const failures = results.filter((result) => result.status === 'rejected')
    if (failures.length === results.length) {
      if (this.newest.get(next.id)?.updatedAt === next.updatedAt) {
        if (previous) this.newest.set(next.id, previous)
        else this.newest.delete(next.id)
      }
      const reason: unknown = failures[0]?.reason
      throw reason instanceof Error ? reason : new Error('No host saved the project.')
    }
    return this.newest.get(next.id) ?? next
  }

  private sync(): void {
    const merged = mergeProjects(this.copiesByHost, this.newest.values(), (serverId) => this.hostIdOf(serverId))
    for (const project of merged.projects) {
      const held = this.newest.get(project.id)
      if (held?.updatedAt !== project.updatedAt || !sameRoots(held.roots, project.roots)) this.newest.set(project.id, project)
    }
    for (const [serverId, copies] of merged.stale) {
      if (this.hostStatus.get(serverId) !== 'ready') continue
      for (const copy of copies) void this.send(serverId, copy)
    }
  }

  private send(serverId: string, copy: Project): Promise<void> {
    const key = `${serverId}\n${copy.id}\n${copy.updatedAt}`
    const known = this.sends.get(key)
    if (known) return known.promise
    const pending: PendingSend = {
      isSettled: false,
      promise: Promise.resolve()
        .then(() => this.access.api(serverId).projectSave(copy))
        .then((kept) => {
          const copies = this.copiesByHost.get(serverId) ?? []
          this.copiesByHost.set(serverId, [...copies.filter((existing) => existing.id !== kept.id), kept])
          this.sync()
        })
        .finally(() => { pending.isSettled = true }),
    }
    this.sends.set(key, pending)
    pending.promise.catch((error) => console.error('project send failed', serverId, error))
    return pending.promise
  }

  private forgetSettledSends(serverId: string): void {
    for (const [key, pending] of this.sends) {
      if (pending.isSettled && key.startsWith(`${serverId}\n`)) this.sends.delete(key)
    }
  }

  private forgetHost(serverId: string): void {
    this.hostStatus.delete(serverId)
    this.listReads.delete(serverId)
    for (const [key, read] of this.memberReads) {
      if (!key.endsWith(`\n${serverId}`)) continue
      this.memberReadings.delete(key)
      if (read.hasAnswer) this.memberReads.set(key, { ...read, state: 'ready', isStale: true })
      else this.memberReads.delete(key)
    }
  }

  private dropMemberRead(key: string): void {
    this.memberReads.delete(key)
    this.memberReadings.delete(key)
  }

  private readyHostsOf(project: Project): ProjectHost[] {
    const hosts: ProjectHost[] = []
    for (const hostId of rootHostIds(project)) {
      const host = this.hostOf(hostId)
      if (host && this.hostStatus.get(host.serverId) === 'ready') hosts.push(host)
    }
    return hosts
  }

  private readFollowedMembers(serverId: string): void {
    for (const projectId of this.membersFollowed) {
      const project = this.projectOf(projectId)
      if (project) this.readChangedMembers(project, serverId)
    }
  }

  private readChangedMembers(project: Project, onlyServerId?: string): void {
    const namedHostIds = new Set<string>()
    for (const host of this.readyHostsOf(project)) {
      namedHostIds.add(host.serverId)
      if (onlyServerId && host.serverId !== onlyServerId) continue
      const read = this.memberReads.get(memberReadKey(project.id, host.serverId))
      if (!read && !this.membersFollowed.has(project.id)) continue
      const isCurrent = read && !read.isStale && read.state !== 'error' && read.rootsKey === hostRootsKey(project, host.hostId ?? '')
      if (!isCurrent) void this.readMembers(project, host)
    }
    if (onlyServerId) return
    for (const key of this.memberReads.keys()) {
      if (!key.startsWith(`${project.id}\n`)) continue
      const serverId = key.slice(project.id.length + 1)
      const isNamed = namedHostIds.has(serverId) || rootHostIds(project).some((hostId) => this.hostOf(hostId)?.serverId === serverId)
      if (!isNamed) this.dropMemberRead(key)
    }
  }

  private async readMembers(project: Project, host: ProjectHost): Promise<void> {
    if (!host.hostId) return
    const key = memberReadKey(project.id, host.serverId)
    const rootsKey = hostRootsKey(project, host.hostId)
    const pending = this.memberReadings.get(key)
    if (pending?.rootsKey === rootsKey) return pending.finished
    const reading: MemberReading = { rootsKey, finished: Promise.resolve() }
    this.memberReadings.set(key, reading)
    reading.finished = this.answerMembers(project, host.serverId, key, reading).finally(() => {
      if (this.memberReadings.get(key) === reading) this.memberReadings.delete(key)
    })
    return reading.finished
  }

  private async answerMembers(project: Project, serverId: string, key: string, reading: MemberReading): Promise<void> {
    const { rootsKey } = reading
    const previous = this.memberReads.get(key) ?? NOT_READ
    const isCurrent = () => this.memberReadings.get(key) === reading
    this.memberReads.set(key, { ...previous, state: 'loading', error: null, rootsKey })
    try {
      const api = this.access.api(serverId)
      const kept = this.copiesByHost.get(serverId)?.find((copy) => copy.id === project.id)
      if ((kept?.updatedAt ?? -1) < project.updatedAt) await this.send(serverId, project)
      const read = await api.projectMemberFolders(project.id)
      if (!isCurrent()) return
      this.memberReads.set(key, { members: read.members, suggestions: suggestionsByRoot(read.suggestions), state: 'ready', isStale: false, hasAnswer: true, error: null, rootsKey })
    } catch (error) {
      if (!isCurrent()) return
      this.memberReads.set(key, {
        ...previous,
        state: 'error',
        isStale: previous.hasAnswer,
        error: error instanceof Error ? error.message : 'The host did not answer.',
        rootsKey,
      })
    }
  }
}
