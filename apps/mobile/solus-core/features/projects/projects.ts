import type { HostApi } from '@solus/client-core/host-api'
import {
  ProjectRootRefused,
  projectsHolding,
  foldersOfGoneHosts,
  hostRootsKey,
  isContainerRoot,
  isSameRoot,
  liveProjects,
  mergeProjects,
  NEW_PROJECT_NEEDS_FOLDERS,
  nextUpdatedAt,
  rootFor,
  rootHostIds,
  rootRefusal,
  sameRoots,
  suggestionsByRoot,
  withoutGoneHosts,
} from '@solus/client-core/projects'
import { withNamedRepositories, withoutFolder } from '@solus/client-core/project-folders'
import {
  hasEnoughFolders,
  type Project,
  type ProjectFolderSuggestion,
  type ProjectMemberFolder,
  type ProjectRoot,
} from '@solus/contracts/projects'
import { withProjectBadge, type ProjectBadge, type ProjectColor, type ProjectBadgeIcon } from '@solus/contracts/project-badge'
import type { HostEventMap, HostEventName } from '@solus/contracts/host-events'
import { hostPathKey } from '@solus/contracts/host-path'
import { Listeners } from '../../lib/listeners'


export type ProjectHostApi = Pick<HostApi, 'projectList' | 'projectSave' | 'projectMemberFolders' | 'projectScanFolder'>

export interface ProjectHostConnection {
  readonly api: ProjectHostApi
  readonly events: { subscribe<K extends HostEventName>(type: K, listener: (payload: HostEventMap[K]) => void): () => void }
}

export interface ProjectMachine {
  hostId: string
  label: string
  connection: ProjectHostConnection | null
  generation: number
}

export interface ProjectsDeps {
  opening?(hostId: string): Promise<Project[] | null> | undefined
  scope(): string
  machines(): ProjectMachine[]
  knowsAllHosts?(): boolean
  onChange(listener: () => void): () => void
  uuid(): string
  now?(): number
}

export type ProjectHostStatus = 'loading' | 'ready' | 'unavailable'

export interface ProjectHost {
  hostId: string
  label: string
  isReady: boolean
  status: ProjectHostStatus | null
}

export interface ProjectRootChoice {
  hostId: string
  path: string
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

interface PendingSend {
  promise: Promise<void>
  isSettled: boolean
}

interface FollowedHost {
  connection: ProjectHostConnection
  generation: number
  stop: () => void
}

const NOT_READ: MemberRead = { members: [], suggestions: new Map(), state: 'loading', isStale: false, hasAnswer: false, error: null, rootsKey: '' }

function memberReadKey(projectId: string, hostId: string): string {
  return `${projectId}\n${hostId}`
}

function requiredName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('A project needs a name.')
  return trimmed
}

export class Projects {
  readonly changes = new Listeners()
  private readonly newest = new Map<string, Project>()
  private readonly hostStatus = new Map<string, ProjectHostStatus>()
  private readonly memberReads = new Map<string, MemberRead>()
  private readonly copiesByHost = new Map<string, Project[]>()
  private readonly listReads = new Map<string, Promise<Project[]>>()
  private readonly sends = new Map<string, PendingSend>()
  private readonly memberReadTokens = new Map<string, number>()
  private memberReadCount = 0
  private readonly membersWatched = new Map<string, number>()
  private readonly followed = new Map<string, FollowedHost>()
  private knownHostsKey: string | null = null
  private watchCount = 0
  private stopWatching: (() => void) | null = null
  private scope: string
  private scopeCount = 0
  private changeCount = 0
  private liveList: { at: number; projects: Project[] } | null = null

  constructor(private readonly deps: ProjectsDeps) {
    this.scope = deps.scope()
  }

  get revision(): number {
    return this.changeCount
  }

  watch(): () => void {
    if (this.watchCount++ === 0) {
      this.stopWatching = this.deps.onChange(() => this.followHosts())
      this.followHosts()
    }
    return () => {
      if (--this.watchCount > 0) return
      this.stopWatching?.()
      this.stopWatching = null
      for (const host of this.followed.values()) host.stop()
      this.followed.clear()
    }
  }

  hosts(): ProjectHost[] {
    return this.deps.machines().map((machine) => ({
      hostId: machine.hostId,
      label: machine.label,
      isReady: machine.connection !== null,
      status: this.hostStatus.get(machine.hostId) ?? null,
    }))
  }

  hostOf(hostId: string): ProjectHost | null {
    return this.hosts().find((host) => host.hostId === hostId) ?? null
  }

  projects(): Project[] {
    if (this.liveList?.at !== this.changeCount) {
      this.liveList = { at: this.changeCount, projects: liveProjects([...this.newest.values()].map((project) => withoutGoneHosts(project, this.isGone))) }
    }
    return this.liveList.projects
  }

  projectOf(projectId: string): Project | undefined {
    return this.projects().find((project) => project.id === projectId)
  }

  isDeleted(projectId: string): boolean {
    return this.newest.get(projectId)?.deletedAt != null
  }

  projectsOfFolder(hostId: string, path: string): Project[] {
    return projectsHolding(this.projects(), { hostId, path })
  }

  isContainerRoot(hostId: string, path: string): boolean {
    return this.containerProjectAt(hostId, path) !== undefined
  }

  containerProjectAt(hostId: string, path: string): Project | undefined {
    return this.projects().find((project) => isContainerRoot([project], { hostId, path }))
  }

  membersOf(projectId: string): ProjectHostFolders[] {
    const project = this.projectOf(projectId)
    if (!project) return []
    return rootHostIds(project).map((hostId) => {
      const host = this.hostOf(hostId)
      const read = host ? this.memberReads.get(memberReadKey(projectId, host.hostId)) : undefined
      const roots = project.roots.filter((root) => root.hostId === hostId)
      const rootKeys = new Set(roots.map((root) => hostPathKey(root.path)))
      return {
        hostId,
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

  async load(hostId: string, opening?: Promise<Project[] | null>): Promise<void> {
    this.followScope()
    const connection = this.connectionOf(hostId)
    if (!connection) return
    if (!this.hostStatus.has(hostId)) this.setStatus(hostId, 'loading')
    const read = Promise.resolve(opening).then(copies => copies ?? connection.api.projectList({ includeDeleted: true }))
    this.listReads.set(hostId, read)
    try {
      const copies = await read
      if (this.listReads.get(hostId) !== read || !this.hostStatus.has(hostId)) return
      this.copiesByHost.set(hostId, copies)
      this.forgetSettledSends(hostId)
      this.setStatus(hostId, 'ready')
      this.sync()
      this.readWatchedMembers(hostId)
    } catch (error) {
      if (this.listReads.get(hostId) !== read) return
      console.error('project list host load failed', hostId, error)
      if (this.hostStatus.has(hostId)) this.setStatus(hostId, 'unavailable')
    } finally {
      if (this.listReads.get(hostId) === read) this.listReads.delete(hostId)
    }
  }

  async create(name: string, roots: readonly ProjectRootChoice[], badge?: ProjectBadge): Promise<Project> {
    const projectName = requiredName(name)
    const scannedRoots: ProjectRoot[] = []
    for (const choice of roots) {
      const root = await this.scannedRoot(choice)
      const refusal = rootRefusal(scannedRoots, root)
      if (refusal) throw new ProjectRootRefused(refusal)
      scannedRoots.push(root)
    }
    if (!hasEnoughFolders({ roots: scannedRoots })) throw new Error(NEW_PROJECT_NEEDS_FOLDERS)
    const project: Project = { id: this.deps.uuid(), name: projectName, roots: scannedRoots, updatedAt: this.now(), deletedAt: null }
    if (badge) project.badge = badge
    return this.commit(project)
  }

  async rename(projectId: string, name: string): Promise<Project> {
    const projectName = requiredName(name)
    const current = this.requiredProject(projectId)
    if (current.name === projectName) return current
    return this.commit({ ...current, name: projectName, updatedAt: nextUpdatedAt(current, this.now()) })
  }

  async setBadge(projectId: string, change: { color?: ProjectColor | null; icon?: ProjectBadgeIcon | null }): Promise<Project> {
    const current = this.requiredProject(projectId)
    const badge = withProjectBadge(current.badge, change)
    if (JSON.stringify(badge) === JSON.stringify(current.badge)) return current
    const { badge: _previous, ...rest } = current
    const next: Project = { ...rest, updatedAt: nextUpdatedAt(current, this.now()) }
    if (badge) next.badge = badge
    return this.commit(next)
  }

  async addRoot(projectId: string, choice: ProjectRootChoice): Promise<Project> {
    this.requiredProject(projectId)
    const root = await this.scannedRoot(choice)
    const current = this.requiredProject(projectId)
    const refusal = rootRefusal(current.roots, root)
    if (refusal) throw new ProjectRootRefused(refusal)
    const saved = await this.commit({ ...current, roots: [...current.roots, root], updatedAt: nextUpdatedAt(current, this.now()) })
    this.readChangedMembers(saved)
    return saved
  }

  async removeRoot(projectId: string, root: Pick<ProjectRoot, 'hostId' | 'path'>): Promise<Project> {
    const current = this.requiredProject(projectId)
    const removed = current.roots.find((existing) => isSameRoot(existing, root))
    if (!removed) return current
    const kept = withoutFolder(current, { repositoryKey: removed.repositoryKey ?? null, roots: [removed] })
    if (!hasEnoughFolders(kept)) throw new ProjectRootRefused('too-few')
    const saved = await this.commit({ ...kept, updatedAt: nextUpdatedAt(current, this.now()) })
    this.readChangedMembers(saved)
    return saved
  }

  async delete(projectId: string): Promise<void> {
    const current = this.requiredProject(projectId)
    const deletedAt = nextUpdatedAt(current, this.now())
    await this.commit({ ...current, updatedAt: deletedAt, deletedAt })
    for (const key of this.memberReads.keys()) {
      if (key.startsWith(`${projectId}\n`)) this.dropMemberRead(key)
    }
    this.changed()
  }

  watchMembers(projectId: string): () => void {
    this.membersWatched.set(projectId, (this.membersWatched.get(projectId) ?? 0) + 1)
    void this.refreshMembers(projectId)
    return () => {
      const count = (this.membersWatched.get(projectId) ?? 1) - 1
      if (count > 0) this.membersWatched.set(projectId, count)
      else this.membersWatched.delete(projectId)
    }
  }

  async refreshMembers(projectId: string): Promise<void> {
    const project = this.projectOf(projectId)
    if (!project) return
    await Promise.all(this.readyHostsOf(project).map((host) => this.readMembers(project, host)))
  }

  forgetHost(hostId: string): void {
    this.followed.get(hostId)?.stop()
    this.followed.delete(hostId)
    this.copiesByHost.delete(hostId)
    this.hostStatus.delete(hostId)
    this.listReads.delete(hostId)
    for (const key of this.sends.keys()) {
      if (key.startsWith(`${hostId}\n`)) this.sends.delete(key)
    }
    for (const key of this.memberReads.keys()) {
      if (key.endsWith(`\n${hostId}`)) this.dropMemberRead(key)
    }
    this.changed()
  }

  private readonly isGone = (hostId: string): boolean =>
    this.deps.knowsAllHosts?.() === true && !this.deps.machines().some((machine) => machine.hostId === hostId)

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private changed(): void {
    this.changeCount++
    this.changes.notify()
  }

  private setStatus(hostId: string, status: ProjectHostStatus): void {
    if (this.hostStatus.get(hostId) === status) return
    this.hostStatus.set(hostId, status)
    this.changed()
  }

  private setMemberRead(key: string, read: MemberRead): void {
    this.memberReads.set(key, read)
    this.changed()
  }

  private followHosts(): void {
    this.followScope()
    const machines = this.deps.machines()
    const knownHostsKey = this.deps.knowsAllHosts?.() ? machines.map((machine) => machine.hostId).join('\n') : null
    if (knownHostsKey !== this.knownHostsKey) {
      this.knownHostsKey = knownHostsKey
      this.changed()
    }
    for (const hostId of new Set([...this.followed.keys(), ...this.copiesByHost.keys()])) {
      if (!machines.some((machine) => machine.hostId === hostId)) this.forgetHost(hostId)
    }
    for (const machine of machines) {
      const followed = this.followed.get(machine.hostId)
      if (!machine.connection) {
        if (followed || this.hostStatus.has(machine.hostId)) this.hostWentAway(machine.hostId)
        continue
      }
      if (followed?.connection === machine.connection && followed.generation === machine.generation) continue
      if (followed) this.hostWentAway(machine.hostId)
      const hostId = machine.hostId
      this.followed.set(hostId, {
        connection: machine.connection,
        generation: machine.generation,
        stop: machine.connection.events.subscribe('projects.changed', () => {
          if (this.hostStatus.has(hostId)) void this.load(hostId)
        }),
      })
      void this.load(hostId, this.deps.opening?.(hostId))
    }
  }

  private followScope(): void {
    const scope = this.deps.scope()
    if (scope === this.scope) return
    this.scope = scope
    this.scopeCount++
    for (const host of this.followed.values()) host.stop()
    this.followed.clear()
    this.newest.clear()
    this.copiesByHost.clear()
    this.hostStatus.clear()
    this.listReads.clear()
    this.sends.clear()
    this.memberReads.clear()
    this.memberReadTokens.clear()
    this.changed()
  }

  private connectionOf(hostId: string): ProjectHostConnection | null {
    return this.deps.machines().find((machine) => machine.hostId === hostId)?.connection ?? null
  }

  private requiredConnection(hostId: string): ProjectHostConnection {
    const connection = this.connectionOf(hostId)
    if (!connection) throw new Error('This host is not ready. Wait until it is connected, then try again.')
    return connection
  }


  private requiredProject(projectId: string): Project {
    const project = this.projectOf(projectId)
    if (!project) throw new Error('This project does not exist.')
    return project
  }

  private async scannedRoot(choice: ProjectRootChoice): Promise<ProjectRoot> {
    const connection = this.requiredConnection(choice.hostId)
    const scan = await connection.api.projectScanFolder(choice.path)
    if (scan.state === 'missing') throw new ProjectRootRefused('missing')
    return rootFor(choice.hostId, scan)
  }

  private async commit(change: Project): Promise<Project> {
    const next = withNamedRepositories({ ...change, roots: [...change.roots, ...foldersOfGoneHosts(this.newest.get(change.id), this.isGone)] })
    const readyHostIds = [...this.hostStatus].filter(([, status]) => status === 'ready').map(([hostId]) => hostId)
    if (readyHostIds.length === 0) throw new Error('No host is ready. Connect a host, then try again.')
    const scopeCount = this.scopeCount
    const previous = this.newest.get(next.id)
    this.newest.set(next.id, next)
    this.changed()
    const results = await Promise.allSettled(readyHostIds.map((hostId) => this.send(hostId, next)))
    if (scopeCount !== this.scopeCount) throw new Error('The account changed before the project was saved.')
    const failures = results.filter((result) => result.status === 'rejected')
    if (failures.length === results.length) {
      if (this.newest.get(next.id)?.updatedAt === next.updatedAt) {
        if (previous) this.newest.set(next.id, previous)
        else this.newest.delete(next.id)
        this.changed()
      }
      const reason: unknown = failures[0]?.reason
      throw reason instanceof Error ? reason : new Error('No host saved the project.')
    }
    return this.newest.get(next.id) ?? next
  }

  private sync(): void {
    const merged = mergeProjects(this.copiesByHost, this.newest.values(), (hostId) => hostId)
    let hasNewer = false
    for (const project of merged.projects) {
      const held = this.newest.get(project.id)
      if (held?.updatedAt === project.updatedAt && sameRoots(held.roots, project.roots)) continue
      this.newest.set(project.id, project)
      hasNewer = true
    }
    if (hasNewer) this.changed()
    for (const [hostId, copies] of merged.stale) {
      if (this.hostStatus.get(hostId) !== 'ready') continue
      for (const copy of copies) void this.send(hostId, copy)
    }
  }

  private send(hostId: string, copy: Project): Promise<void> {
    const key = `${hostId}\n${copy.id}\n${copy.updatedAt}`
    const known = this.sends.get(key)
    if (known) return known.promise
    const scopeCount = this.scopeCount
    const pending: PendingSend = {
      isSettled: false,
      promise: Promise.resolve()
        .then(() => this.requiredConnection(hostId).api.projectSave(copy))
        .then((kept) => {
          if (scopeCount !== this.scopeCount) return
          const copies = this.copiesByHost.get(hostId) ?? []
          this.copiesByHost.set(hostId, [...copies.filter((existing) => existing.id !== kept.id), kept])
          this.sync()
        })
        .finally(() => { pending.isSettled = true }),
    }
    this.sends.set(key, pending)
    pending.promise.catch((error) => console.error('project send failed', hostId, error))
    return pending.promise
  }

  private forgetSettledSends(hostId: string): void {
    for (const [key, pending] of this.sends) {
      if (pending.isSettled && key.startsWith(`${hostId}\n`)) this.sends.delete(key)
    }
  }

  private hostWentAway(hostId: string): void {
    this.followed.get(hostId)?.stop()
    this.followed.delete(hostId)
    this.hostStatus.delete(hostId)
    this.listReads.delete(hostId)
    for (const [key, read] of this.memberReads) {
      if (!key.endsWith(`\n${hostId}`)) continue
      this.memberReadTokens.delete(key)
      if (read.hasAnswer) this.memberReads.set(key, { ...read, state: 'ready', isStale: true })
      else this.memberReads.delete(key)
    }
    this.changed()
  }

  private dropMemberRead(key: string): void {
    this.memberReads.delete(key)
    this.memberReadTokens.delete(key)
  }

  private readyHostsOf(project: Project): ProjectHost[] {
    const hosts: ProjectHost[] = []
    for (const hostId of rootHostIds(project)) {
      const host = this.hostOf(hostId)
      if (host && this.hostStatus.get(host.hostId) === 'ready') hosts.push(host)
    }
    return hosts
  }

  private readWatchedMembers(hostId: string): void {
    for (const projectId of this.membersWatched.keys()) {
      const project = this.projectOf(projectId)
      if (project) this.readChangedMembers(project, hostId)
    }
  }

  private readChangedMembers(project: Project, onlyHostId?: string): void {
    const namedHostIds = new Set<string>()
    for (const host of this.readyHostsOf(project)) {
      namedHostIds.add(host.hostId)
      if (onlyHostId && host.hostId !== onlyHostId) continue
      const read = this.memberReads.get(memberReadKey(project.id, host.hostId))
      if (!read && !this.membersWatched.has(project.id)) continue
      const isCurrent = read && !read.isStale && read.state !== 'error' && read.rootsKey === hostRootsKey(project, host.hostId)
      if (!isCurrent) void this.readMembers(project, host)
    }
    if (onlyHostId) return
    let hasDropped = false
    for (const key of this.memberReads.keys()) {
      if (!key.startsWith(`${project.id}\n`)) continue
      const hostId = key.slice(project.id.length + 1)
      const isNamed = namedHostIds.has(hostId) || rootHostIds(project).includes(hostId)
      if (isNamed) continue
      this.dropMemberRead(key)
      hasDropped = true
    }
    if (hasDropped) this.changed()
  }

  private async readMembers(project: Project, host: ProjectHost): Promise<void> {
    const connection = this.connectionOf(host.hostId)
    if (!connection) return
    const key = memberReadKey(project.id, host.hostId)
    const previous = this.memberReads.get(key) ?? NOT_READ
    const rootsKey = hostRootsKey(project, host.hostId)
    const token = ++this.memberReadCount
    this.memberReadTokens.set(key, token)
    const isCurrent = () => this.memberReadTokens.get(key) === token
    this.setMemberRead(key, { ...previous, state: 'loading', error: null, rootsKey })
    try {
      const kept = this.copiesByHost.get(host.hostId)?.find((copy) => copy.id === project.id)
      if ((kept?.updatedAt ?? -1) < project.updatedAt) await this.send(host.hostId, project)
      const read = await connection.api.projectMemberFolders(project.id)
      if (!isCurrent()) return
      this.setMemberRead(key, { members: read.members, suggestions: suggestionsByRoot(read.suggestions), state: 'ready', isStale: false, hasAnswer: true, error: null, rootsKey })
    } catch (error) {
      if (!isCurrent()) return
      this.setMemberRead(key, {
        ...previous,
        state: 'error',
        isStale: previous.hasAnswer,
        error: error instanceof Error ? error.message : 'The host did not answer.',
        rootsKey,
      })
    }
  }
}
