import type { HostApi } from '@solus/client-core/host-api'
import {
  CodebaseRootRefused,
  codebasesHolding,
  hostRootsKey,
  isContainerRoot,
  isLiveCodebase,
  isSameRoot,
  liveCodebases,
  mergeCodebases,
  NEW_CODEBASE_NEEDS_FOLDERS,
  nextUpdatedAt,
  rootFor,
  rootInstallationIds,
  rootRefusal,
  rootRemovalRefusal,
} from '@solus/client-core/codebases'
import {
  hasEnoughRoots,
  type Codebase,
  type CodebaseFolderSuggestion,
  type CodebaseMember,
  type CodebaseRoot,
} from '@solus/contracts/codebases'
import { withCodebaseBadge, type CodebaseColor, type CodebaseIcon } from '@solus/contracts/codebase-badge'
import type { HostEventMap, HostEventName } from '@solus/contracts/host-events'
import { hostPathKey } from '@solus/contracts/host-path'
import { Listeners } from '../../lib/listeners'


export type CodebaseHostApi = Pick<HostApi, 'codebaseList' | 'codebaseSave' | 'codebaseMembers' | 'codebaseScanFolder'>

export interface CodebaseHostConnection {
  readonly api: CodebaseHostApi
  readonly events: { subscribe<K extends HostEventName>(type: K, listener: (payload: HostEventMap[K]) => void): () => void }
}

export interface CodebaseMachine {
  hostId: string
  installationId: string
  label: string
  connection: CodebaseHostConnection | null
  generation: number
}

export interface CodebasesDeps {
  opening?(hostId: string): Promise<Codebase[] | null> | undefined
  scope(): string
  machines(): CodebaseMachine[]
  onChange(listener: () => void): () => void
  uuid(): string
  now?(): number
}

export type CodebaseHostStatus = 'loading' | 'ready' | 'unavailable'

export interface CodebaseHost {
  hostId: string
  installationId: string
  label: string
  isReady: boolean
  status: CodebaseHostStatus | null
}

export interface CodebaseRootChoice {
  hostId: string
  path: string
}

export interface CodebaseRootMembers {
  root: CodebaseRoot
  member: CodebaseMember | null
  found: CodebaseMember[]
  suggestions: CodebaseFolderSuggestion[]
}

export type CodebaseHostPresence = 'ready' | 'away' | 'unknown'

export interface CodebaseHostMembers {
  installationId: string
  hostId: string | null
  label: string | null
  presence: CodebaseHostPresence
  state: 'idle' | 'loading' | 'ready' | 'error'
  isStale: boolean
  error: string | null
  roots: CodebaseRootMembers[]
}

interface MemberRead {
  members: CodebaseMember[]
  suggestions: Map<string, CodebaseFolderSuggestion[]>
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
  connection: CodebaseHostConnection
  generation: number
  stop: () => void
}

const CLIENT_COPIES = '\u0000client'

const NOT_READ: MemberRead = { members: [], suggestions: new Map(), state: 'loading', isStale: false, hasAnswer: false, error: null, rootsKey: '' }

function memberReadKey(codebaseId: string, hostId: string): string {
  return `${codebaseId}\n${hostId}`
}

function requiredName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('A codebase needs a name.')
  return trimmed
}

export class Codebases {
  readonly changes = new Listeners()
  private readonly newest = new Map<string, Codebase>()
  private readonly hostStatus = new Map<string, CodebaseHostStatus>()
  private readonly memberReads = new Map<string, MemberRead>()
  private readonly copiesByHost = new Map<string, Codebase[]>()
  private readonly listReads = new Map<string, Promise<Codebase[]>>()
  private readonly sends = new Map<string, PendingSend>()
  private readonly memberReadTokens = new Map<string, number>()
  private memberReadCount = 0
  private readonly membersWatched = new Map<string, number>()
  private readonly followed = new Map<string, FollowedHost>()
  private watchCount = 0
  private stopWatching: (() => void) | null = null
  private scope: string
  private scopeCount = 0
  private changeCount = 0
  private liveList: { at: number; codebases: Codebase[] } | null = null

  constructor(private readonly deps: CodebasesDeps) {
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

  hosts(): CodebaseHost[] {
    return this.deps.machines().map((machine) => ({
      hostId: machine.hostId,
      installationId: machine.installationId,
      label: machine.label,
      isReady: machine.connection !== null,
      status: this.hostStatus.get(machine.hostId) ?? null,
    }))
  }

  hostOf(installationId: string): CodebaseHost | null {
    const hosts = this.hosts()
    return hosts.find((host) => host.installationId === installationId)
      ?? hosts.find((host) => host.hostId === installationId)
      ?? null
  }

  codebases(): Codebase[] {
    if (this.liveList?.at !== this.changeCount) {
      this.liveList = { at: this.changeCount, codebases: liveCodebases(this.newest.values()) }
    }
    return this.liveList.codebases
  }

  codebaseOf(codebaseId: string): Codebase | undefined {
    const codebase = this.newest.get(codebaseId)
    return codebase && isLiveCodebase(codebase) ? codebase : undefined
  }

  isDeleted(codebaseId: string): boolean {
    return this.newest.get(codebaseId)?.deletedAt != null
  }

  codebasesOfFolder(hostId: string, path: string): Codebase[] {
    const installationId = this.installationIdOf(hostId)
    return installationId ? codebasesHolding(this.codebases(), { installationId, path }) : []
  }

  isContainerRoot(hostId: string, path: string): boolean {
    return this.containerCodebaseAt(hostId, path) !== undefined
  }

  containerCodebaseAt(hostId: string, path: string): Codebase | undefined {
    const installationId = this.installationIdOf(hostId)
    if (installationId === null) return undefined
    return this.codebases().find((codebase) => isContainerRoot([codebase], { installationId, path }))
  }

  membersOf(codebaseId: string): CodebaseHostMembers[] {
    const codebase = this.codebaseOf(codebaseId)
    if (!codebase) return []
    return rootInstallationIds(codebase).map((installationId) => {
      const host = this.hostOf(installationId)
      const read = host ? this.memberReads.get(memberReadKey(codebaseId, host.hostId)) : undefined
      const roots = codebase.roots.filter((root) => root.installationId === installationId)
      const rootKeys = new Set(roots.map((root) => hostPathKey(root.path)))
      return {
        installationId,
        hostId: host?.hostId ?? null,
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

  async load(hostId: string, opening?: Promise<Codebase[] | null>): Promise<void> {
    this.followScope()
    const connection = this.connectionOf(hostId)
    if (!connection) return
    if (!this.hostStatus.has(hostId)) this.setStatus(hostId, 'loading')
    const read = Promise.resolve(opening).then(copies => copies ?? connection.api.codebaseList({ includeDeleted: true }))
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
      console.error('codebase list host load failed', hostId, error)
      if (this.hostStatus.has(hostId)) this.setStatus(hostId, 'unavailable')
    } finally {
      if (this.listReads.get(hostId) === read) this.listReads.delete(hostId)
    }
  }

  async create(name: string, roots: readonly CodebaseRootChoice[]): Promise<Codebase> {
    const codebaseName = requiredName(name)
    const scannedRoots: CodebaseRoot[] = []
    for (const choice of roots) {
      const root = await this.scannedRoot(choice)
      const refusal = rootRefusal(scannedRoots, root)
      if (refusal) throw new CodebaseRootRefused(refusal)
      scannedRoots.push(root)
    }
    if (!hasEnoughRoots(scannedRoots)) throw new Error(NEW_CODEBASE_NEEDS_FOLDERS)
    return this.commit({ id: this.deps.uuid(), name: codebaseName, roots: scannedRoots, updatedAt: this.now(), deletedAt: null })
  }

  async rename(codebaseId: string, name: string): Promise<Codebase> {
    const codebaseName = requiredName(name)
    const current = this.requiredCodebase(codebaseId)
    if (current.name === codebaseName) return current
    return this.commit({ ...current, name: codebaseName, updatedAt: nextUpdatedAt(current, this.now()) })
  }

  async setBadge(codebaseId: string, change: { color?: CodebaseColor | null; icon?: CodebaseIcon | null }): Promise<Codebase> {
    const current = this.requiredCodebase(codebaseId)
    const badge = withCodebaseBadge(current.badge, change)
    if (JSON.stringify(badge) === JSON.stringify(current.badge)) return current
    const { badge: _previous, ...rest } = current
    const next: Codebase = { ...rest, updatedAt: nextUpdatedAt(current, this.now()) }
    if (badge) next.badge = badge
    return this.commit(next)
  }

  async addRoot(codebaseId: string, choice: CodebaseRootChoice): Promise<Codebase> {
    this.requiredCodebase(codebaseId)
    const root = await this.scannedRoot(choice)
    const current = this.requiredCodebase(codebaseId)
    const refusal = rootRefusal(current.roots, root)
    if (refusal) throw new CodebaseRootRefused(refusal)
    const saved = await this.commit({ ...current, roots: [...current.roots, root], updatedAt: nextUpdatedAt(current, this.now()) })
    this.readChangedMembers(saved)
    return saved
  }

  async removeRoot(codebaseId: string, root: Pick<CodebaseRoot, 'installationId' | 'path'>): Promise<Codebase> {
    const current = this.requiredCodebase(codebaseId)
    const roots = current.roots.filter((existing) => !isSameRoot(existing, root))
    if (roots.length === current.roots.length) return current
    const refusal = rootRemovalRefusal(current.roots, root)
    if (refusal) throw new CodebaseRootRefused(refusal)
    const saved = await this.commit({ ...current, roots, updatedAt: nextUpdatedAt(current, this.now()) })
    this.readChangedMembers(saved)
    return saved
  }

  async delete(codebaseId: string): Promise<void> {
    const current = this.requiredCodebase(codebaseId)
    const deletedAt = nextUpdatedAt(current, this.now())
    await this.commit({ ...current, updatedAt: deletedAt, deletedAt })
    for (const key of this.memberReads.keys()) {
      if (key.startsWith(`${codebaseId}\n`)) this.dropMemberRead(key)
    }
    this.changed()
  }

  watchMembers(codebaseId: string): () => void {
    this.membersWatched.set(codebaseId, (this.membersWatched.get(codebaseId) ?? 0) + 1)
    void this.refreshMembers(codebaseId)
    return () => {
      const count = (this.membersWatched.get(codebaseId) ?? 1) - 1
      if (count > 0) this.membersWatched.set(codebaseId, count)
      else this.membersWatched.delete(codebaseId)
    }
  }

  async refreshMembers(codebaseId: string): Promise<void> {
    const codebase = this.codebaseOf(codebaseId)
    if (!codebase) return
    await Promise.all(this.readyHostsOf(codebase).map((host) => this.readMembers(codebase, host)))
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

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private changed(): void {
    this.changeCount++
    this.changes.notify()
  }

  private setStatus(hostId: string, status: CodebaseHostStatus): void {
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
        stop: machine.connection.events.subscribe('codebases.changed', () => {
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

  private connectionOf(hostId: string): CodebaseHostConnection | null {
    return this.deps.machines().find((machine) => machine.hostId === hostId)?.connection ?? null
  }

  private requiredConnection(hostId: string): CodebaseHostConnection {
    const connection = this.connectionOf(hostId)
    if (!connection) throw new Error('This host is not ready. Wait until it is connected, then try again.')
    return connection
  }

  private installationIdOf(hostId: string): string | null {
    return this.deps.machines().find((machine) => machine.hostId === hostId)?.installationId ?? null
  }

  private requiredCodebase(codebaseId: string): Codebase {
    const codebase = this.codebaseOf(codebaseId)
    if (!codebase) throw new Error('This codebase does not exist.')
    return codebase
  }

  private async scannedRoot(choice: CodebaseRootChoice): Promise<CodebaseRoot> {
    const connection = this.requiredConnection(choice.hostId)
    const installationId = this.installationIdOf(choice.hostId)
    if (!installationId) throw new Error('This host is not ready. Wait until it is connected, then try again.')
    const scan = await connection.api.codebaseScanFolder(choice.path)
    if (scan.state === 'missing') throw new CodebaseRootRefused('missing')
    return rootFor(installationId, scan)
  }

  private async commit(next: Codebase): Promise<Codebase> {
    const readyHostIds = [...this.hostStatus].filter(([, status]) => status === 'ready').map(([hostId]) => hostId)
    if (readyHostIds.length === 0) throw new Error('No host is ready. Connect a host, then try again.')
    const scopeCount = this.scopeCount
    const previous = this.newest.get(next.id)
    this.newest.set(next.id, next)
    this.changed()
    const results = await Promise.allSettled(readyHostIds.map((hostId) => this.send(hostId, next)))
    if (scopeCount !== this.scopeCount) throw new Error('The account changed before the codebase was saved.')
    const failures = results.filter((result) => result.status === 'rejected')
    if (failures.length === results.length) {
      if (this.newest.get(next.id) === next) {
        if (previous) this.newest.set(next.id, previous)
        else this.newest.delete(next.id)
        this.changed()
      }
      const reason: unknown = failures[0]?.reason
      throw reason instanceof Error ? reason : new Error('No host saved the codebase.')
    }
    return this.newest.get(next.id) ?? next
  }

  private sync(): void {
    const merged = mergeCodebases(new Map([...this.copiesByHost, [CLIENT_COPIES, [...this.newest.values()]]]))
    let hasNewer = false
    for (const codebase of merged.codebases) {
      if (this.newest.get(codebase.id)?.updatedAt === codebase.updatedAt) continue
      this.newest.set(codebase.id, codebase)
      hasNewer = true
    }
    if (hasNewer) this.changed()
    for (const [hostId, copies] of merged.stale) {
      if (this.hostStatus.get(hostId) !== 'ready') continue
      for (const copy of copies) void this.send(hostId, copy)
    }
  }

  private send(hostId: string, copy: Codebase): Promise<void> {
    const key = `${hostId}\n${copy.id}\n${copy.updatedAt}`
    const known = this.sends.get(key)
    if (known) return known.promise
    const scopeCount = this.scopeCount
    const pending: PendingSend = {
      isSettled: false,
      promise: Promise.resolve()
        .then(() => this.requiredConnection(hostId).api.codebaseSave(copy))
        .then((kept) => {
          if (scopeCount !== this.scopeCount) return
          const copies = this.copiesByHost.get(hostId) ?? []
          this.copiesByHost.set(hostId, [...copies.filter((existing) => existing.id !== kept.id), kept])
          if (kept.updatedAt > copy.updatedAt) this.sync()
        })
        .finally(() => { pending.isSettled = true }),
    }
    this.sends.set(key, pending)
    pending.promise.catch((error) => console.error('codebase send failed', hostId, error))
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

  private readyHostsOf(codebase: Codebase): CodebaseHost[] {
    const hosts: CodebaseHost[] = []
    for (const installationId of rootInstallationIds(codebase)) {
      const host = this.hostOf(installationId)
      if (host && this.hostStatus.get(host.hostId) === 'ready') hosts.push(host)
    }
    return hosts
  }

  private readWatchedMembers(hostId: string): void {
    for (const codebaseId of this.membersWatched.keys()) {
      const codebase = this.codebaseOf(codebaseId)
      if (codebase) this.readChangedMembers(codebase, hostId)
    }
  }

  private readChangedMembers(codebase: Codebase, onlyHostId?: string): void {
    const namedHostIds = new Set<string>()
    for (const host of this.readyHostsOf(codebase)) {
      namedHostIds.add(host.hostId)
      if (onlyHostId && host.hostId !== onlyHostId) continue
      const read = this.memberReads.get(memberReadKey(codebase.id, host.hostId))
      if (!read && !this.membersWatched.has(codebase.id)) continue
      const isCurrent = read && !read.isStale && read.state !== 'error' && read.rootsKey === hostRootsKey(codebase, host.installationId)
      if (!isCurrent) void this.readMembers(codebase, host)
    }
    if (onlyHostId) return
    let hasDropped = false
    for (const key of this.memberReads.keys()) {
      if (!key.startsWith(`${codebase.id}\n`)) continue
      const hostId = key.slice(codebase.id.length + 1)
      const isNamed = namedHostIds.has(hostId) || rootInstallationIds(codebase).some((installationId) => this.hostOf(installationId)?.hostId === hostId)
      if (isNamed) continue
      this.dropMemberRead(key)
      hasDropped = true
    }
    if (hasDropped) this.changed()
  }

  private async readMembers(codebase: Codebase, host: CodebaseHost): Promise<void> {
    const connection = this.connectionOf(host.hostId)
    if (!connection) return
    const key = memberReadKey(codebase.id, host.hostId)
    const previous = this.memberReads.get(key) ?? NOT_READ
    const rootsKey = hostRootsKey(codebase, host.installationId)
    const token = ++this.memberReadCount
    this.memberReadTokens.set(key, token)
    const isCurrent = () => this.memberReadTokens.get(key) === token
    this.setMemberRead(key, { ...previous, state: 'loading', error: null, rootsKey })
    try {
      const kept = this.copiesByHost.get(host.hostId)?.find((copy) => copy.id === codebase.id)
      if ((kept?.updatedAt ?? -1) < codebase.updatedAt) await this.send(host.hostId, codebase)
      const members = await connection.api.codebaseMembers(codebase.id)
      if (!isCurrent()) return
      const answered: MemberRead = { members, suggestions: previous.suggestions, state: 'ready', isStale: false, hasAnswer: true, error: null, rootsKey }
      this.setMemberRead(key, answered)
      const suggestions = new Map<string, CodebaseFolderSuggestion[]>()
      for (const member of members) {
        if (member.discovered || member.state === 'missing') continue
        const scan = await connection.api.codebaseScanFolder(member.path).catch(() => null)
        if (!isCurrent()) return
        if (scan?.suggestions.length) suggestions.set(hostPathKey(member.path), scan.suggestions)
      }
      this.setMemberRead(key, { ...answered, suggestions })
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
