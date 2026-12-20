import type { SessionDirectoryPage } from '@solus/contracts/host-api'
import type { MobileSessionCache } from './session-cache'
import { isLiveProject } from '@solus/client-core/projects'
import { usesWindowFilter, visibleInWindow } from '@solus/client-core/organization-filter'
import { keepEqual, sameItems } from '@solus/client-core/keep-equal'
import type { PinnedSession, FolderEntry, SessionRecord } from '@solus/contracts/types'
import { Listeners } from '../../lib/listeners'
import type { HostRegistry } from '../hosts/host-registry'
import type { CloudSessions, CloudSessionRecord } from './cloud-sessions'
import type { SessionRunHosts } from './session-run-hosts'
import { ShareArrivals } from './shared-with-you'
import { markStart } from '../../lib/start-trace'


export interface SolusThreadShell {
  readonly key: string
  readonly hostId: string
  readonly hostLabel: string
  readonly record: SessionRecord
  readonly cloudOnly?: true
}

export interface SolusFolderShell {
  readonly key: string
  readonly hostId: string
  readonly hostLabel: string
  readonly folder: FolderEntry
}

export type HostThreadsState =
  | { kind: 'idle' }
  | { kind: 'loading'; previous: HostThreads | null }
  | { kind: 'loaded'; value: HostThreads }
  | { kind: 'error'; message: string; previous: HostThreads | null }

export interface HostThreads {
  readonly opening?: Pick<SessionDirectoryPage, 'pins' | 'projects' | 'automations'>
  readonly revision?: string
  readonly threads: readonly SolusThreadShell[]
  readonly unlisted?: readonly SolusThreadShell[]
  readonly folders: readonly SolusFolderShell[]
  readonly indexing: boolean
}

interface MergedThreads {
  readonly threads: readonly SolusThreadShell[]
  readonly unlisted: readonly SolusThreadShell[]
  readonly folders: readonly SolusFolderShell[]
}

export function threadKey(hostId: string, sessionId: string): string {
  return `${hostId}\u0000${sessionId}`
}

export function folderRows(hostId: string, hostLabel: string, folders: FolderEntry[], previous?: readonly SolusFolderShell[]) {
  const held = new Map(previous?.map(row => [row.folder.path, row]))
  const rows = folders.map(folder => {
    const row = { key: threadKey(hostId, folder.path), hostId, hostLabel, folder }
    const prior = held.get(folder.path)
    return prior ? keepEqual(row, prior) : row
  })
  return previous && sameItems(previous, rows) ? previous : rows
}

const IDLE = { kind: 'idle' } as const

export interface PresumedHost {
  readonly id: string
  readonly hostId: string
  readonly identityKey?: string
}

export interface ThreadDirectoryShell {
  restoreSync?(hostId: string): HostThreads | null
  restore(hostId: string): Promise<HostThreads | null>
  follows(hostId: string): boolean
  reload(hostId: string): void
}

const CLOUD_LABEL = 'Solus Cloud'

export class ThreadDirectory {
  readonly changes = new Listeners()
  private readonly hosts = new Map<string, HostThreadsState>()
  private readonly openingByHost = new Map<string, {
    projects: Map<string, NonNullable<SessionDirectoryPage['projects']>[number]>
    automations: Map<string, string>
  }>()

  openingProject(hostId: string, projectId: string) {
    const copy = this.openingByHost.get(hostId)?.projects.get(projectId)
    return copy && isLiveProject(copy) ? copy : undefined
  }

  openingAutomation(hostId: string, automationId: string) {
    return this.openingByHost.get(hostId)?.automations.get(automationId)
  }

  private readonly restores = new Map<string, Promise<void>>()
  private readonly presumed = new Map<string, PresumedHost>()
  private readonly positions = new Map<string, Map<string, number>>()
  private lastReplacement?: { previous: readonly SolusThreadShell[]; positions: number[] }
  private hasCopies = false
  private visiblePositions = new Map<string, number>()
  private organizationId: string | null = null
  private merged: MergedThreads = { threads: [], unlisted: [], folders: [] }
  private rememberedByKey = new Map<string, SolusThreadShell>()
  private shownRemembered: readonly SolusThreadShell[] | undefined
  private readonly shareArrivals = new ShareArrivals()
  private readonly shareListeners = new Set<(threads: readonly SolusThreadShell[]) => void>()
  private cloudShells = new Map<string, SolusThreadShell>()
  private readonly cloudShellOf = new WeakMap<CloudSessionRecord, SolusThreadShell>()

  constructor(
    private readonly registry: HostRegistry,
    private readonly nameOf: (hostId: string) => string | undefined,
    private readonly runHosts?: Pick<SessionRunHosts, 'turnsFor' | 'readOnce' | 'changes'>,
    private readonly cloud?: Pick<CloudSessions, 'onlyInCloud' | 'changes'>,
    private readonly cache?: MobileSessionCache,
    private readonly isContainerRoot: (hostId: string, path: string) => boolean = () => false,
    private readonly restorePins?: (hostId: string, pins: readonly PinnedSession[]) => void,
    private readonly shell?: ThreadDirectoryShell,
  ) {
    runHosts?.changes.subscribe(() => {
      if (this.hasCopies) this.remerge(true)
    })
    cloud?.changes.subscribe(() => this.remerge())
  }

  restoreSync(hostId: string, presumed?: PresumedHost): boolean {
    if (this.restores.has(hostId)) return false
    const host = this.registry.host(hostId) ?? presumed
    if (!host || !this.shell?.restoreSync) return false
    const current = this.stateOf(hostId)
    if (current.kind === 'loaded' || (current.kind !== 'idle' && current.previous)) return true
    const cached = this.shell.restoreSync(hostId)
    if (!cached) return false
    if (host === presumed) this.presumed.set(hostId, presumed)
    markStart('shell_read:found-sync')
    if (cached.opening) this.restorePins?.(hostId, cached.opening.pins)
    this.set(hostId, current.kind === 'error' ? { ...current, previous: cached } : { kind: 'loading', previous: cached })
    return true
  }

  restore(hostId: string, presumed?: PresumedHost): Promise<void> {
    const held = this.restores.get(hostId)
    if (held) return held
    if (this.restoreSync(hostId, presumed)) return Promise.resolve()
    const host = this.registry.host(hostId) ?? presumed
    const cache = this.cache
    if (!host || (!cache && !this.shell)) return Promise.resolve()
    if (host === presumed) this.presumed.set(hostId, presumed)
    const savedShell = this.shell ? this.shell.restore(hostId).catch(() => null) : Promise.resolve(null)
    const pending = savedShell.then(shell => {
      markStart(`shell_read:${shell ? 'found' : 'none'}`)
      return shell ?? cache?.forHost(hostId).directory().then(directory => {
        markStart(`directory_read:${directory ? directory.threads.length : 'none'}`)
        return directory
      }) ?? null
    }).then(cached => {
      const currentHost = this.registry.host(hostId) ?? this.presumed.get(hostId)
      if (!cached || this.restores.get(hostId) !== pending ||
          !currentHost || currentHost.hostId !== host.hostId ||
          (host.identityKey && currentHost.identityKey !== host.identityKey)) return
      const current = this.stateOf(hostId)
      if (current.kind === 'loaded' || (current.kind !== 'idle' && current.previous)) return
      if (cached.opening) this.restorePins?.(hostId, cached.opening.pins)
      this.set(hostId, current.kind === 'error' ? { ...current, previous: cached } : { kind: 'loading', previous: cached })
    }).finally(() => {
      if (this.restores.get(hostId) === pending) this.restores.delete(hostId)
    })
    this.restores.set(hostId, pending)
    return pending
  }

  presumes(hostId: string): boolean {
    return this.presumed.has(hostId)
  }

  confirmPresumedHosts(): string[] {
    const listsAnswered = this.registry.listState() !== 'loading' && this.registry.directoryState() !== 'loading'
    const dropped: string[] = []
    for (const [hostId, presumed] of this.presumed) {
      const host = this.registry.host(hostId)
      if (host && host.hostId === presumed.hostId &&
          (!presumed.identityKey || !host.identityKey || host.identityKey === presumed.identityKey)) this.presumed.delete(hostId)
      else if (host || listsAnswered) {
        this.forgetHost(hostId)
        dropped.push(hostId)
      }
    }
    return dropped
  }

  hostIds(): string[] {
    return [...new Set([...this.hosts.keys(), ...this.restores.keys()])]
  }

  cloudHostIds(): ReadonlySet<string> {
    return new Set(this.registry.hosts().filter((host) => host.uplink?.kind === 'cloud').map((host) => host.id))
  }

  selectOrganization(organizationId: string | null): void {
    if (this.organizationId === organizationId) return
    this.organizationId = organizationId
    this.remerge()
  }

  stateOf = (hostId: string): HostThreadsState => this.hosts.get(hostId) ?? IDLE

  threads = (): readonly SolusThreadShell[] => this.merged.threads

  changedPositions(previous: readonly SolusThreadShell[], previousFactsKeys: readonly string[]): number[] | undefined {
    if (previous !== this.merged.threads && previous !== this.lastReplacement?.previous) return undefined
    const positions = previous === this.merged.threads ? [] : [...this.lastReplacement!.positions]
    for (const key of previousFactsKeys) {
      const index = this.visiblePositions.get(key)
      if (index !== undefined) positions.push(index)
    }
    return positions
  }

  unlistedThreads = (): readonly SolusThreadShell[] => this.merged.unlisted

  folders = (): readonly SolusFolderShell[] => this.merged.folders

  followContainerRoots(): void {
    const folders = this.listedFolders()
    if (sameItems(folders, this.merged.folders)) return
    this.merged = { ...this.merged, folders }
    this.changes.notify()
  }

  subscribeShares(listener: (threads: readonly SolusThreadShell[]) => void): () => void {
    this.shareListeners.add(listener)
    return () => { this.shareListeners.delete(listener) }
  }

  remember(threads: readonly SolusThreadShell[]): void {
    let hasChanged = false
    for (const thread of threads) {
      const held = this.rememberedByKey.get(thread.key)
      const kept = held && keepEqual(thread.record, held.record) === held.record ? held : thread
      this.rememberedByKey.delete(thread.key)
      this.rememberedByKey.set(thread.key, kept)
      hasChanged ||= kept !== held
    }
    while (this.rememberedByKey.size > 200) this.rememberedByKey.delete(this.rememberedByKey.keys().next().value!)
    if (!hasChanged) return
    this.shownRemembered = undefined
    this.changes.notify()
  }

  remembered = (): readonly SolusThreadShell[] => (this.shownRemembered ??= [...this.rememberedByKey.values()].filter(thread =>
    visibleInWindow(thread.record.organizationId, this.organizationId, usesWindowFilter(thread.hostId, this.cloudHostIds()))))

  thread = (hostId: string, sessionId: string): SolusThreadShell | null => {
    const state = this.stateOf(hostId)
    const value = state.kind === 'loaded' ? state.value : state.kind === 'idle' ? null : state.previous
    const key = threadKey(hostId, sessionId)
    const position = this.positions.get(hostId)?.get(sessionId)
    return (position === undefined ? undefined : value?.threads[position])
      ?? value?.unlisted?.find((thread) => thread.key === key)
      ?? this.rememberedByKey.get(key)
      ?? this.cloudShells.get(key)
      ?? null
  }

  isLoading = (): boolean =>
    this.registry.hosts().some((host) => {
      const state = this.stateOf(host.id)
      return state.kind === 'idle' || (state.kind === 'loading' && state.previous === null)
    })

  load(hostId: string): void {
    if (this.shell?.follows(hostId)) this.shell.reload(hostId)
  }

  shownValue(hostId: string): HostThreads | null {
    const state = this.stateOf(hostId)
    return state.kind === 'loaded' ? state.value : state.kind === 'idle' ? null : state.previous
  }

  receiveShell(hostId: string, value: HostThreads, live: boolean): void {
    const prior = this.stateOf(hostId)
    if (prior.kind === (live ? 'loaded' : 'loading') && this.shownValue(hostId) === value) return
    this.set(hostId, live ? { kind: 'loaded', value } : { kind: 'loading', previous: value })
    if (!live) return
    const threads = value.threads
    const shared = this.shareArrivals.take(hostId, threads.map(thread => thread.record))
      .map(record => threads.find(thread => thread.record === record)!)
    if (shared.length) for (const listener of Array.from(this.shareListeners)) listener(shared)
  }

  shellFailed(hostId: string, message: string): void {
    const state = this.stateOf(hostId)
    if (state.kind === 'error' && state.message === message) return
    this.set(hostId, { kind: 'error', message, previous: this.shownValue(hostId) })
  }

  forgetHost(hostId: string): void {
    this.restores.delete(hostId)
    this.presumed.delete(hostId)
    this.openingByHost.delete(hostId)
    this.hosts.delete(hostId)
    this.positions.delete(hostId)
    this.shareArrivals.forget(hostId)
    this.rememberedByKey = new Map([...this.rememberedByKey].filter(([, thread]) => thread.hostId !== hostId))
    this.remerge()
  }

  private set(hostId: string, state: HostThreadsState): void {
    const value = state.kind === 'loaded' ? state.value : state.kind === 'idle' ? null : state.previous
    const prior = this.stateOf(hostId)
    const previous = prior.kind === 'loaded' ? prior.value : prior.kind === 'idle' ? null : prior.previous
    if (previous?.opening !== value?.opening) {
      const facts = value?.opening
      if (facts) this.openingByHost.set(hostId, {
        projects: new Map(facts.projects?.map(row => [row.id, row])),
        automations: new Map(facts.automations.map(row => [row.id, row.name])),
      })
      else this.openingByHost.delete(hostId)
    }
    this.hosts.set(hostId, state)
    const retryCopies = this.hasCopies && prior.kind !== 'loaded' && state.kind === 'loaded'
    if (!retryCopies && previous === value) {
      this.changes.notify()
      return
    }
    if (!retryCopies && previous && value && previous.opening === value.opening && previous.folders === value.folders &&
        previous.unlisted === value.unlisted && this.replaceSameOrder(previous.threads, value.threads)) {
      this.changes.notify()
      return
    }
    if (previous?.threads !== value?.threads) this.positions.set(hostId, new Map(value?.threads.map((row, index) => [row.record.sessionId, index])))
    this.remerge()
  }

  private replaceSameOrder(previous: readonly SolusThreadShell[], next: readonly SolusThreadShell[]): boolean {
    if (previous.length !== next.length) return false
    const positions: number[] = []
    const shown = this.merged.threads
    let updated: SolusThreadShell[] | undefined
    for (let index = 0; index < next.length; index++) {
      const row = next[index]!
      const held = previous[index]!
      if (row === held) continue
      if (row.key !== held.key || row.record.organizationId !== held.record.organizationId) return false
      const position = this.visiblePositions.get(row.key)
      if (position === undefined) {
        if (this.rememberedByKey.has(row.key)) return false
        continue
      }
      updated ??= shown.slice()
      updated[position] = row
      positions.push(position)
    }
    if (updated) {
      for (const position of positions) {
        const time = updated[position]!.record.lastActivityAt
        if (time === shown[position]!.record.lastActivityAt) continue
        // A new tie needs the directory's stable host order.
        if (time >= (updated[position - 1]?.record.lastActivityAt ?? Infinity) ||
            time <= (updated[position + 1]?.record.lastActivityAt ?? -Infinity)) return false
      }
      for (const position of positions) {
        const row = updated[position]!
        if (this.rememberedByKey.has(row.key)) this.rememberedByKey.set(row.key, row)
      }
      this.shownRemembered = undefined
      this.lastReplacement = { previous: shown, positions }
      this.merged = { ...this.merged, threads: updated }
    }
    return true
  }

  private remerge(onlyHostChoice = false): void {
    const threads: SolusThreadShell[] = []
    const unlisted: SolusThreadShell[] = []
    const cloudHostIds = this.cloudHostIds()
    const listedByHost = new Set<string>()
    for (const [hostId, state] of this.hosts) {
      const value = state.kind === 'loaded' ? state.value : state.kind === 'idle' ? null : state.previous
      if (!value) continue
      for (const thread of value.threads) listedByHost.add(thread.record.sessionId)
      for (const thread of value.unlisted ?? []) listedByHost.add(thread.record.sessionId)
      const usesFilter = usesWindowFilter(hostId, cloudHostIds)
      threads.push(...value.threads.filter((thread) => visibleInWindow(thread.record.organizationId, this.organizationId, usesFilter)))
      unlisted.push(...(value.unlisted ?? []).filter((thread) => visibleInWindow(thread.record.organizationId, this.organizationId, usesFilter)))
    }
    this.cloudShells = this.cloudOnlyShells(listedByHost)
    threads.push(...this.cloudShells.values())
    threads.sort((a, b) => b.record.lastActivityAt - a.record.lastActivityAt)
    if (this.rememberedByKey.size) {
      for (const thread of threads) if (this.rememberedByKey.has(thread.key)) this.rememberedByKey.set(thread.key, thread)
    }
    this.shownRemembered = undefined
    unlisted.sort((a, b) => b.record.lastActivityAt - a.record.lastActivityAt)
    const folders = this.listedFolders()
    const held = this.merged
    this.hasCopies = false
    const shownThreads = this.oneRowPerSession(threads, held.threads)
    const shownUnlisted = this.oneRowPerSession(unlisted, held.unlisted)
    this.lastReplacement = undefined
    const sameThreads = sameItems(shownThreads, held.threads)
    if (onlyHostChoice && sameThreads && sameItems(shownUnlisted, held.unlisted)) return
    if (!sameThreads) {
      this.visiblePositions = new Map(shownThreads.map((row, index) => [row.key, index]))
    }
    this.merged = {
      threads: sameThreads ? held.threads : shownThreads,
      unlisted: sameItems(shownUnlisted, held.unlisted) ? held.unlisted : shownUnlisted,
      folders: sameItems(folders, held.folders) ? held.folders : folders,
    }
    this.changes.notify()
  }

  private listedFolders(): SolusFolderShell[] {
    const folders: SolusFolderShell[] = []
    for (const [hostId, state] of this.hosts) {
      const value = state.kind === 'loaded' ? state.value : state.kind === 'idle' ? null : state.previous
      if (!value) continue
      for (const folder of value.folders) {
        if (!this.isContainerRoot(hostId, folder.folder.path)) folders.push(folder)
      }
    }
    return folders.sort((a, b) => a.folder.folderName.localeCompare(b.folder.folderName))
  }

  private cloudOnlyShells(listedByHost: ReadonlySet<string>): Map<string, SolusThreadShell> {
    const shells = new Map<string, SolusThreadShell>()
    for (const { hostId, isLastRunHost, record } of this.cloud?.onlyInCloud((sessionId) => listedByHost.has(sessionId)) ?? []) {
      const hostLabel = isLastRunHost ? this.nameOf(hostId) ?? CLOUD_LABEL : CLOUD_LABEL
      const kept = this.cloudShellOf.get(record)
      const shell: SolusThreadShell = kept?.hostId === hostId && kept.hostLabel === hostLabel
        ? kept
        : { key: threadKey(hostId, record.sessionId), hostId, hostLabel, record, cloudOnly: true }
      this.cloudShellOf.set(record, shell)
      shells.set(shell.key, shell)
    }
    return shells
  }

  private oneRowPerSession(threads: SolusThreadShell[], shown: readonly SolusThreadShell[]): SolusThreadShell[] {
    const runHosts = this.runHosts
    if (!runHosts) return threads
    const bySession = new Map<string, SolusThreadShell[]>()
    for (const thread of threads) {
      const group = bySession.get(thread.record.sessionId)
      if (group) group.push(thread)
      else bySession.set(thread.record.sessionId, [thread])
    }
    if (bySession.size === threads.length) return threads
    this.hasCopies = true
    const shownHost = new Map(shown.map((thread) => [thread.record.sessionId, thread.hostId]))
    const unknownByHost = new Map<string, string[]>()
    const kept = new Set<SolusThreadShell>()
    for (const [sessionId, group] of bySession) {
      if (group.length === 1) {
        kept.add(group[0]!)
        continue
      }
      const hostIds = group.map((thread) => thread.hostId)
      for (const hostId of hostIds) {
        const ids = unknownByHost.get(hostId)
        if (ids) ids.push(sessionId)
        else unknownByHost.set(hostId, [sessionId])
      }
      const chosen = runHosts.turnsFor(sessionId).listedHost(hostIds, shownHost.get(sessionId) ?? null)
      kept.add(group.find((thread) => thread.hostId === chosen) ?? group[0]!)
    }
    for (const [hostId, sessionIds] of unknownByHost) runHosts.readOnce(hostId, sessionIds)
    return threads.filter((thread) => kept.has(thread))
  }
}
