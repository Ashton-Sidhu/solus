import { SvelteMap } from 'svelte/reactivity'
import type {
  Codebase,
  CodebaseFolderScan,
  CodebaseFolderSuggestion,
  CodebaseMember,
  CodebaseRoot,
} from '@solus/contracts/codebases'
import { hasEnoughFolders } from '@solus/contracts/codebases'
import type { CodebaseBadge } from '@solus/contracts/codebase-badge'
import type { CodebaseProject } from '@solus/contracts/shared-projects'
import { hostPathKey } from '@solus/contracts/host-path'
import type { Place } from '@solus/contracts/types'
import {
  CodebaseRootRefused,
  codebasesHolding,
  hostRootsKey,
  isContainerRoot,
  isLiveCodebase,
  liveCodebases,
  mergeCodebases,
  NEW_CODEBASE_NEEDS_FOLDERS,
  newRootHeldElsewhere,
  nextUpdatedAt,
  rootFor,
  rootInstallationIds,
  rootRefusal,
} from '@solus/client-core/codebases'
import { liveCodebaseHostAccess, type CodebaseHostAccess, type CodebaseMachine } from './codebase-host-access'
import { provideCodebaseRules } from './codebase-rules'


export type CodebaseHostStatus = 'loading' | 'ready' | 'unavailable'

export interface CodebaseHost extends CodebaseMachine {
  status: CodebaseHostStatus | null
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
  serverId: string | null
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

const CLIENT_COPIES = '\u0000client'

const NOT_READ: MemberRead = { members: [], suggestions: new Map(), state: 'loading', isStale: false, hasAnswer: false, error: null, rootsKey: '' }

function memberReadKey(codebaseId: string, serverId: string): string {
  return `${codebaseId}\n${serverId}`
}

function requiredName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('A project needs a name.')
  return trimmed
}

export class CodebasesStore {
  private readonly newest = new SvelteMap<string, Codebase>()
  private readonly hostStatus = new SvelteMap<string, CodebaseHostStatus>()
  private readonly memberReads = new SvelteMap<string, MemberRead>()
  private readonly copiesByHost = new Map<string, Codebase[]>()
  private readonly listReads = new Map<string, Promise<Codebase[]>>()
  private readonly sends = new Map<string, PendingSend>()
  private readonly memberReadTokens = new Map<string, number>()
  private memberReadCount = 0
  private readonly membersWatched = new Map<string, number>()
  private watchCount = 0
  private stopWatching: (() => void) | null = null

  constructor(
    private readonly access: CodebaseHostAccess = liveCodebaseHostAccess,
    private readonly now: () => number = Date.now,
  ) {}

  watch(): () => void {
    if (this.watchCount++ === 0) {
      const stopChanged = this.access.onCodebasesChanged((serverId) => {
        if (this.hostStatus.has(serverId)) void this.load(serverId)
      })
      const stopReadiness = this.access.onReadinessChange((serverId, isReady) => {
        if (isReady) void this.load(serverId)
        else this.forgetHost(serverId)
      })
      this.stopWatching = () => { stopChanged(); stopReadiness() }
      for (const machine of this.access.machines()) {
        if (machine.isReady) void this.load(machine.serverId)
      }
    }
    return () => {
      if (--this.watchCount > 0) return
      this.stopWatching?.()
      this.stopWatching = null
    }
  }

  get hosts(): CodebaseHost[] {
    return this.access.machines().map((machine) => ({ ...machine, status: this.hostStatus.get(machine.serverId) ?? null }))
  }

  hostOf(installationId: string): CodebaseHost | null {
    const hosts = this.hosts
    const resolvedId = this.access.resolveId(installationId)
    return hosts.find((host) => host.installationId === installationId)
      ?? hosts.find((host) => host.serverId === resolvedId)
      ?? null
  }

  get codebases(): Codebase[] {
    return liveCodebases(this.newest.values())
  }

  codebaseOf(codebaseId: string): Codebase | undefined {
    const codebase = this.newest.get(codebaseId)
    return codebase && isLiveCodebase(codebase) ? codebase : undefined
  }

  isDeleted(codebaseId: string): boolean {
    const codebase = this.newest.get(codebaseId)
    return !!codebase && codebase.deletedAt !== null
  }

  codebasesOfFolder(folder: Place): Codebase[] {
    const installationId = this.installationIdOf(folder.serverId)
    return installationId ? codebasesHolding(this.codebases, { installationId, path: folder.path }) : []
  }

  isContainerRoot(folder: Place): boolean {
    const installationId = this.installationIdOf(folder.serverId)
    return !!installationId && isContainerRoot(this.codebases, { installationId, path: folder.path })
  }

  membersOf(codebaseId: string): CodebaseHostMembers[] {
    const codebase = this.codebaseOf(codebaseId)
    if (!codebase) return []
    return rootInstallationIds(codebase).map((installationId) => {
      const host = this.hostOf(installationId)
      const read = host ? this.memberReads.get(memberReadKey(codebaseId, host.serverId)) : undefined
      const roots = codebase.roots.filter((root) => root.installationId === installationId)
      const rootKeys = new Set(roots.map((root) => hostPathKey(root.path)))
      return {
        installationId,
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

  async load(serverId: string): Promise<void> {
    if (!this.access.machines().some((machine) => machine.serverId === serverId)) return
    if (!this.hostStatus.has(serverId)) this.hostStatus.set(serverId, 'loading')
    const read = Promise.resolve().then(() => this.access.api(serverId).codebaseList({ includeDeleted: true }))
    this.listReads.set(serverId, read)
    try {
      const copies = await read
      if (this.listReads.get(serverId) !== read || !this.hostStatus.has(serverId)) return
      this.copiesByHost.set(serverId, copies)
      this.forgetSettledSends(serverId)
      this.hostStatus.set(serverId, 'ready')
      this.sync()
      this.readWatchedMembers(serverId)
    } catch (error) {
      if (this.listReads.get(serverId) !== read) return
      console.error('codebase list host load failed', serverId, error)
      if (this.hostStatus.has(serverId)) this.hostStatus.set(serverId, 'unavailable')
    } finally {
      if (this.listReads.get(serverId) === read) this.listReads.delete(serverId)
    }
  }

  scanFolder(folder: Place): Promise<CodebaseFolderScan> {
    return this.access.api(folder.serverId).codebaseScanFolder(folder.path)
  }

  async createProject(draft: { name: string; badge: CodebaseBadge | undefined; roots: readonly CodebaseRoot[]; project: CodebaseProject }): Promise<Codebase> {
    const name = requiredName(draft.name)
    const roots: CodebaseRoot[] = []
    for (const root of draft.roots) {
      const refusal = rootRefusal(roots, root)
      if (refusal) throw new CodebaseRootRefused(refusal)
      roots.push(root)
    }
    if (!hasEnoughFolders({ roots, project: draft.project })) throw new Error(NEW_CODEBASE_NEEDS_FOLDERS)
    const next: Codebase = { id: crypto.randomUUID(), name, roots, updatedAt: this.now(), deletedAt: null, project: draft.project }
    if (draft.badge) next.badge = draft.badge
    this.assertFoldersFree(next, undefined)
    return this.commit(next)
  }

  async saveProject(codebaseId: string, change: { name?: string | undefined; badge?: CodebaseBadge | null | undefined; roots?: readonly CodebaseRoot[]; project?: CodebaseProject }): Promise<Codebase> {
    const current = this.requiredCodebase(codebaseId)
    const { badge: _badge, ...rest } = current
    const next: Codebase = { ...rest, updatedAt: nextUpdatedAt(current, this.now()) }
    if (change.name !== undefined) next.name = requiredName(change.name)
    const badge = change.badge === undefined ? current.badge : change.badge ?? undefined
    if (badge) next.badge = badge
    if (change.roots) {
      if (!hasEnoughFolders({ roots: change.roots, project: change.project ?? current.project })) throw new CodebaseRootRefused('too-few')
      next.roots = [...change.roots]
    }
    if (change.project) next.project = change.project
    this.assertFoldersFree(next, current)
    const saved = await this.commit(next)
    if (change.roots) this.readChangedMembers(saved)
    return saved
  }

  async addRoot(codebaseId: string, choice: Place): Promise<Codebase> {
    this.requiredCodebase(codebaseId)
    const root = await this.scannedRoot(choice)
    const current = this.requiredCodebase(codebaseId)
    const refusal = rootRefusal(current.roots, root)
    if (refusal) throw new CodebaseRootRefused(refusal)
    const next: Codebase = { ...current, roots: [...current.roots, root], updatedAt: nextUpdatedAt(current, this.now()) }
    this.assertFoldersFree(next, current)
    const saved = await this.commit(next)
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

  private installationIdOf(serverId: string): string | null {
    return this.access.machines().find((machine) => machine.serverId === serverId)?.installationId ?? null
  }

  private requiredCodebase(codebaseId: string): Codebase {
    const codebase = this.codebaseOf(codebaseId)
    if (!codebase) throw new Error('This codebase does not exist.')
    return codebase
  }

  private assertFoldersFree(next: Codebase, current: Codebase | undefined): void {
    const refusal = newRootHeldElsewhere(this.newest.values(), next, current)
    if (refusal) throw new Error(refusal)
  }

  private async scannedRoot(choice: Place): Promise<CodebaseRoot> {
    const installationId = this.installationIdOf(choice.serverId)
    if (!installationId) throw new Error('This host is not ready. Wait until it is connected, then try again.')
    const scan = await this.access.api(choice.serverId).codebaseScanFolder(choice.path)
    if (scan.state === 'missing') throw new CodebaseRootRefused('missing')
    return rootFor(installationId, scan)
  }

  private async commit(next: Codebase): Promise<Codebase> {
    const readyHostIds = [...this.hostStatus].filter(([, status]) => status === 'ready').map(([serverId]) => serverId)
    if (readyHostIds.length === 0) throw new Error('No host is ready. Connect a host, then try again.')
    const previous = this.newest.get(next.id)
    this.newest.set(next.id, next)
    const results = await Promise.allSettled(readyHostIds.map((serverId) => this.send(serverId, next)))
    const failures = results.filter((result) => result.status === 'rejected')
    if (failures.length === results.length) {
      if (this.newest.get(next.id) === next) {
        if (previous) this.newest.set(next.id, previous)
        else this.newest.delete(next.id)
      }
      const reason: unknown = failures[0]?.reason
      throw reason instanceof Error ? reason : new Error('No host saved the codebase.')
    }
    return this.newest.get(next.id) ?? next
  }

  private sync(): void {
    const merged = mergeCodebases(new Map([...this.copiesByHost, [CLIENT_COPIES, [...this.newest.values()]]]))
    for (const codebase of merged.codebases) {
      if (this.newest.get(codebase.id)?.updatedAt !== codebase.updatedAt) this.newest.set(codebase.id, codebase)
    }
    for (const [serverId, copies] of merged.stale) {
      if (this.hostStatus.get(serverId) !== 'ready') continue
      for (const copy of copies) void this.send(serverId, copy)
    }
  }

  private send(serverId: string, copy: Codebase): Promise<void> {
    const key = `${serverId}\n${copy.id}\n${copy.updatedAt}`
    const known = this.sends.get(key)
    if (known) return known.promise
    const pending: PendingSend = {
      isSettled: false,
      promise: Promise.resolve()
        .then(() => this.access.api(serverId).codebaseSave(copy))
        .then((kept) => {
          const copies = this.copiesByHost.get(serverId) ?? []
          this.copiesByHost.set(serverId, [...copies.filter((existing) => existing.id !== kept.id), kept])
          if (kept.updatedAt > copy.updatedAt) this.sync()
        })
        .finally(() => { pending.isSettled = true }),
    }
    this.sends.set(key, pending)
    pending.promise.catch((error) => console.error('codebase send failed', serverId, error))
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
      this.memberReadTokens.delete(key)
      if (read.hasAnswer) this.memberReads.set(key, { ...read, state: 'ready', isStale: true })
      else this.memberReads.delete(key)
    }
  }

  private dropMemberRead(key: string): void {
    this.memberReads.delete(key)
    this.memberReadTokens.delete(key)
  }

  private readyHostsOf(codebase: Codebase): CodebaseHost[] {
    const hosts: CodebaseHost[] = []
    for (const installationId of rootInstallationIds(codebase)) {
      const host = this.hostOf(installationId)
      if (host && this.hostStatus.get(host.serverId) === 'ready') hosts.push(host)
    }
    return hosts
  }

  private readWatchedMembers(serverId: string): void {
    for (const codebaseId of this.membersWatched.keys()) {
      const codebase = this.codebaseOf(codebaseId)
      if (codebase) this.readChangedMembers(codebase, serverId)
    }
  }

  private readChangedMembers(codebase: Codebase, onlyServerId?: string): void {
    const namedHostIds = new Set<string>()
    for (const host of this.readyHostsOf(codebase)) {
      namedHostIds.add(host.serverId)
      if (onlyServerId && host.serverId !== onlyServerId) continue
      const read = this.memberReads.get(memberReadKey(codebase.id, host.serverId))
      if (!read && !this.membersWatched.has(codebase.id)) continue
      const isCurrent = read && !read.isStale && read.state !== 'error' && read.rootsKey === hostRootsKey(codebase, host.installationId ?? '')
      if (!isCurrent) void this.readMembers(codebase, host)
    }
    if (onlyServerId) return
    for (const key of this.memberReads.keys()) {
      if (!key.startsWith(`${codebase.id}\n`)) continue
      const serverId = key.slice(codebase.id.length + 1)
      const isNamed = namedHostIds.has(serverId) || rootInstallationIds(codebase).some((installationId) => this.hostOf(installationId)?.serverId === serverId)
      if (!isNamed) this.dropMemberRead(key)
    }
  }

  private async readMembers(codebase: Codebase, host: CodebaseHost): Promise<void> {
    if (!host.installationId) return
    const key = memberReadKey(codebase.id, host.serverId)
    const previous = this.memberReads.get(key) ?? NOT_READ
    const rootsKey = hostRootsKey(codebase, host.installationId)
    const token = ++this.memberReadCount
    this.memberReadTokens.set(key, token)
    const isCurrent = () => this.memberReadTokens.get(key) === token
    this.memberReads.set(key, { ...previous, state: 'loading', error: null, rootsKey })
    try {
      const api = this.access.api(host.serverId)
      const kept = this.copiesByHost.get(host.serverId)?.find((copy) => copy.id === codebase.id)
      if ((kept?.updatedAt ?? -1) < codebase.updatedAt) await this.send(host.serverId, codebase)
      const members = await api.codebaseMembers(codebase.id)
      if (!isCurrent()) return
      const answered: MemberRead = { members, suggestions: previous.suggestions, state: 'ready', isStale: false, hasAnswer: true, error: null, rootsKey }
      this.memberReads.set(key, answered)
      const suggestions = new Map<string, CodebaseFolderSuggestion[]>()
      for (const member of members) {
        if (member.discovered || member.state === 'missing') continue
        const scan = await api.codebaseScanFolder(member.path).catch(() => null)
        if (!isCurrent()) return
        if (scan?.suggestions.length) suggestions.set(hostPathKey(member.path), scan.suggestions)
      }
      this.memberReads.set(key, { ...answered, suggestions })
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

export const codebasesStore = new CodebasesStore()

provideCodebaseRules({
  isContainerRoot: (folder) => codebasesStore.isContainerRoot(folder),
  codebaseOf: (codebaseId) => codebasesStore.codebaseOf(codebaseId),
})
