import { z } from 'zod'
import { keepEqual, sameItems } from '@solus/client-core/keep-equal'
import type { HostApi } from '@solus/client-core/host-api'
import type { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import type { HostFacts } from '@solus/client-core/host-facts'
import type {
  SessionShellChange,
  SessionShellChanges,
  SessionShellCursor,
  SessionShellOpenRequest,
  SessionShellOpenResult,
  SessionShellRow,
  SessionShellSnapshot,
} from '@solus/contracts/session-shell'
import { settleFor } from '@solus/contracts/session-state'
import type { PinnedSession, FolderEntry, SessionRecord } from '@solus/contracts/types'
import { Listeners } from '../../lib/listeners'
import { folderRows, threadKey, type HostThreads, type SolusThreadShell } from './thread-directory'


export type SessionShellStatus = 'empty' | 'cached' | 'synchronizing' | 'live'

export interface SessionShellProgress {
  readonly status: SessionShellStatus
  readonly sequence: number | null
  readonly generation: number
}

export interface SessionShellStore {
  loadSync?(hostId: string, scope: string): string | null
  load(hostId: string, scope: string): Promise<string | null>
  save(hostId: string, scope: string, payload: string): Promise<void>
  forget(hostId: string): Promise<void>
}

export interface SessionShellConnection {
  readonly api: Pick<HostApi, 'sessionShellOpen'>
  readonly events: Pick<HostEventSubscriber, 'subscribe'>
  readonly state: { readonly readiness: string; readonly sessionGeneration: number }
}

interface SavedSessionShell {
  version: 2
  scope: string
  hostLabel: string
  snapshot: SessionShellSnapshot
  completedDays?: number
}

const SAVE_DELAY_MS = 500
const DAY_MS = 86_400_000

function isBeforeCompletedWindow({ record, pinnedAt }: SessionShellRow, settledAfter: number): boolean {
  const { settledAt } = settleFor(record.state, record.view)
  return settledAt !== null && settledAt < settledAfter &&
    record.view?.snoozedUntil == null && pinnedAt === null && record.grantedAt == null
}

export function withinCompletedWindow(snapshot: SessionShellSnapshot, settledAfter: number): SessionShellSnapshot {
  if (!snapshot.rows.some(row => isBeforeCompletedWindow(row, settledAfter))) return snapshot
  return { ...snapshot, rows: snapshot.rows.filter(row => !isBeforeCompletedWindow(row, settledAfter)) }
}

export function readsSessionShell(facts: Pick<HostFacts, 'value' | 'when'>): boolean | Promise<boolean> {
  const capabilities = facts.value('capabilities')
  if (capabilities) return capabilities.sessionShell === true
  return facts.when('capabilities').then(read => read.sessionShell === true, () => false)
}

const newestFirst = (a: SessionShellRow, b: SessionShellRow) => b.record.lastActivityAt - a.record.lastActivityAt

const positionsByRows = new WeakMap<readonly SessionShellRow[], ReadonlyMap<string, number>>()

function applyActivityChanges(rows: readonly SessionShellRow[], changes: readonly SessionShellChange[], updated?: SessionShellRow[]): SessionShellRow[] | null {
  let positions = positionsByRows.get(rows)
  if (!positions) {
    positions = new Map(rows.map(({ record }, index) => [record.sessionId, index]))
    positionsByRows.set(rows, positions)
  }
  let nextRows: SessionShellRow[] | undefined
  for (const change of changes) {
    if (change.kind !== 'row.activity') continue
    const source = nextRows ?? rows
    const index = positions.get(change.sessionId)
    if (index === undefined) continue
    const held = source[index]!
    if (change.agentActivity === held.agentActivity) continue
    nextRows ??= rows.slice()
    nextRows[index] = { ...held, agentActivity: change.agentActivity }
    updated?.push(nextRows[index]!)
  }
  if (nextRows) positionsByRows.set(nextRows, positions)
  return nextRows ?? null
}

export function applySessionShellChanges(snapshot: SessionShellSnapshot, { cursor, changes }: Pick<SessionShellChanges, 'cursor' | 'changes'>, activityRows?: SessionShellRow[]): SessionShellSnapshot {
  const sameCursor = sameShellCursor(cursor, snapshot.cursor) && cursor.sequence === snapshot.cursor.sequence
  if (!changes.length) return sameCursor ? snapshot : { ...snapshot, cursor }
  if (changes.every(change => change.kind === 'row.activity')) {
    const nextRows = applyActivityChanges(snapshot.rows, changes, activityRows)
    if (!nextRows) return sameCursor ? snapshot : { ...snapshot, cursor }
    return { ...snapshot, cursor: sameCursor ? snapshot.cursor : cursor, rows: nextRows }
  }
  const next = new ShellEdit(snapshot)
  for (const change of changes) next.apply(change)
  const { projects, indexing } = next
  const nextRows = next.rows
    ? (next.orderDirty ? [...next.rows.values()].sort(newestFirst) : [...next.rows.values()])
    : snapshot.rows
  const nextFolders = next.folders ? [...next.folders.values()] : snapshot.folders
  const rowsUnchanged = sameItems(nextRows, snapshot.rows)
  const foldersUnchanged = sameItems(nextFolders, snapshot.folders)
  if (sameCursor && rowsUnchanged && foldersUnchanged && projects === snapshot.projects && indexing === snapshot.indexing) return snapshot
  return {
    cursor: sameCursor ? snapshot.cursor : cursor,
    rows: rowsUnchanged ? snapshot.rows : nextRows,
    folders: foldersUnchanged ? snapshot.folders : nextFolders,
    projects,
    indexing,
  }
}

class ShellEdit {
  rows: Map<string, SessionShellRow> | undefined
  orderDirty = false
  folders: Map<string, FolderEntry> | undefined
  projects: SessionShellSnapshot['projects']
  indexing: boolean

  constructor(private readonly snapshot: SessionShellSnapshot) {
    this.projects = snapshot.projects
    this.indexing = snapshot.indexing
  }

  apply(change: SessionShellChange): void {
    switch (change.kind) {
      case 'row.updated': {
        const rows = this.rowMap()
        const held = rows.get(change.row.record.sessionId)
        const nextRow = held ? keepRow(change.row, held) : change.row
        if (!held || nextRow.record.lastActivityAt !== held.record.lastActivityAt) this.orderDirty = true
        rows.set(change.row.record.sessionId, nextRow)
        return
      }
      case 'row.removed':
        this.rowMap().delete(change.sessionId)
        return
      case 'row.activity': {
        const rows = this.rowMap()
        const held = rows.get(change.sessionId)
        if (held && keepEqual(change.agentActivity, held.agentActivity) !== held.agentActivity) rows.set(change.sessionId, { ...held, agentActivity: change.agentActivity })
        return
      }
      case 'folder.updated': {
        const folders = this.folderMap()
        const held = folders.get(change.folder.path)
        folders.set(change.folder.path, held ? keepEqual(change.folder, held) : change.folder)
        return
      }
      case 'folder.removed':
        this.folderMap().delete(change.path)
        return
      case 'projects.updated':
        this.projects = this.projects ? keepEqual(change.projects, this.projects) : change.projects
        return
      case 'indexing.changed':
        this.indexing = change.indexing
    }
  }

  private rowMap(): Map<string, SessionShellRow> {
    return (this.rows ??= new Map(this.snapshot.rows.map(row => [row.record.sessionId, row])))
  }

  private folderMap(): Map<string, FolderEntry> {
    return (this.folders ??= new Map(this.snapshot.folders.map(folder => [folder.path, folder])))
  }
}

function keepSnapshotRows(next: SessionShellSnapshot, held: SessionShellSnapshot | null): SessionShellSnapshot {
  if (!held) return next
  const rows = new Map(held.rows.map(row => [row.record.sessionId, row]))
  const folders = new Map(held.folders.map(folder => [folder.path, folder]))
  const nextRows = next.rows.map(row => {
    const prior = rows.get(row.record.sessionId)
    return prior ? keepRow(row, prior) : row
  })
  const nextFolders = next.folders.map(folder => {
    const prior = folders.get(folder.path)
    return prior ? keepEqual(folder, prior) : folder
  })
  return {
    ...next,
    rows: sameItems(nextRows, held.rows) ? held.rows : nextRows,
    folders: sameItems(nextFolders, held.folders) ? held.folders : nextFolders,
    projects: next.projects && held.projects ? keepEqual(next.projects, held.projects) : next.projects,
  }
}

function sameRecordIdentity(a: SessionRecord, b: SessionRecord): boolean {
  return a.sessionId === b.sessionId && a.provider === b.provider && a.organizationId === b.organizationId &&
    a.ownerKey === b.ownerKey && a.projectPath === b.projectPath && a.projectRemote === b.projectRemote &&
    a.runnerHostId === b.runnerHostId && a.parentSessionId === b.parentSessionId && a.rootSessionId === b.rootSessionId &&
    a.projectId === b.projectId && a.projectRoot === b.projectRoot && a.cwd === b.cwd && a.isWorktree === b.isWorktree &&
    a.branch === b.branch && a.slug === b.slug
}

function sameRecordStateScalars(a: SessionRecord, b: SessionRecord): boolean {
  return a.lastActivityAt === b.lastActivityAt && a.createdAt === b.createdAt && a.size === b.size &&
    a.status === b.status && a.title === b.title && a.customTitle === b.customTitle &&
    a.model === b.model && a.reasoningEffort === b.reasoningEffort && a.listed === b.listed &&
    a.hasPendingQuestion === b.hasPendingQuestion && a.role === b.role && a.place === b.place &&
    a.head === b.head && a.syncedTurn === b.syncedTurn && a.lastRunHostId === b.lastRunHostId &&
    a.runningHostId === b.runningHostId && a.sharedBy === b.sharedBy && a.grantedAt === b.grantedAt
}

function sameOptionalView(a: SessionRecord['view'], b: SessionRecord['view']): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.archivedAt === b.archivedAt && a.settledAt === b.settledAt && a.snoozedUntil === b.snoozedUntil &&
    a.snoozeNote === b.snoozeNote && a.viewedAt === b.viewedAt &&
    a.readState?.revision === b.readState?.revision && a.readState?.unread === b.readState?.unread &&
    a.readState?.turnId === b.readState?.turnId &&
    a.pinOrderKey === b.pinOrderKey && a.activeOrderKey === b.activeOrderKey
}

function sameOptionalState(a: SessionRecord['state'], b: SessionRecord['state']): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.settledAt === b.settledAt && a.autoSettleDisabledAt === b.autoSettleDisabledAt
}

function sameStringList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function sameRecordObjects(a: SessionRecord, b: SessionRecord): boolean {
  if (!sameOptionalView(a.view, b.view) || !sameOptionalState(a.state, b.state)) return false
  if (!sameStringList(a.earlierProviders, b.earlierProviders)) return false
  if (a.execution !== b.execution && keepEqual(a.execution, b.execution) !== b.execution) return false
  if (a.pullRequests !== b.pullRequests && keepEqual(a.pullRequests, b.pullRequests) !== b.pullRequests) return false
  if (a.dismissedPullRequests !== b.dismissedPullRequests && keepEqual(a.dismissedPullRequests, b.dismissedPullRequests) !== b.dismissedPullRequests) return false
  if (a.startedBy !== b.startedBy && keepEqual(a.startedBy, b.startedBy) !== b.startedBy) return false
  if (a.attachedFolders !== b.attachedFolders && keepEqual(a.attachedFolders, b.attachedFolders) !== b.attachedFolders) return false
  if (a.delegation !== b.delegation && keepEqual(a.delegation, b.delegation) !== b.delegation) return false
  if (a.publication !== b.publication && keepEqual(a.publication, b.publication) !== b.publication) return false
  return true
}

function sameSessionRecord(a: SessionRecord, b: SessionRecord): boolean {
  return a === b || (sameRecordStateScalars(a, b) && sameRecordIdentity(a, b) && sameRecordObjects(a, b))
}

function keepRow(next: SessionShellRow, held: SessionShellRow): SessionShellRow {
  const record = sameSessionRecord(next.record, held.record) ? held.record : next.record
  if (record === held.record && next.pinnedAt === held.pinnedAt && next.automationName === held.automationName &&
      next.agentActivity === held.agentActivity &&
      (next.attention === held.attention || keepEqual(next.attention, held.attention) === held.attention)) return held
  return record === next.record ? next : { ...next, record }
}

function sameShellCursor(a: SessionShellCursor, b: SessionShellCursor): boolean {
  return a.epoch === b.epoch && a.scopeKey === b.scopeKey
}

const savedRowSchema = z.looseObject({ record: z.looseObject({ sessionId: z.string(), lastActivityAt: z.number() }) })
const savedFolderSchema = z.looseObject({ path: z.string() })
const savedProjectSchema = z.looseObject({ id: z.string() })
const savedEnvelopeSchema = z.object({
  version: z.literal(2),
  scope: z.string(),
  hostLabel: z.string(),
  completedDays: z.number().optional(),
  snapshot: z.object({
    cursor: z.object({ epoch: z.string(), scopeKey: z.string(), sequence: z.number() }),
    rows: z.custom<SessionShellRow[]>((value) => Array.isArray(value) && (value.length === 0 || (savedRowSchema.safeParse(value[0]).success && savedRowSchema.safeParse(value[value.length - 1]).success))),
    folders: z.custom<FolderEntry[]>((value) => Array.isArray(value) && (value.length === 0 || savedFolderSchema.safeParse(value[0]).success)),
    projects: z.custom<SessionShellSnapshot['projects']>((value) => value === null || (Array.isArray(value) && (value.length === 0 || savedProjectSchema.safeParse(value[0]).success))),
    indexing: z.boolean(),
  }),
})
const savedShellSchema = z.custom<SavedSessionShell>(value => savedEnvelopeSchema.safeParse(value).success)

function readSaved(payload: string, scope: string): SavedSessionShell | null {
  let parsed: ReturnType<typeof savedShellSchema.safeParse>
  try {
    parsed = savedShellSchema.safeParse(JSON.parse(payload))
  } catch {
    return null
  }
  return parsed.success && parsed.data.scope === scope ? parsed.data : null
}

export function shellPins(hostId: string, rows: readonly SessionShellRow[]): PinnedSession[] {
  const pins: PinnedSession[] = []
  for (let index = 0; index < rows.length; index++) {
    const { record, pinnedAt } = rows[index]!
    if (pinnedAt === null) continue
    pins.push({
      sessionId: record.sessionId,
      serverId: hostId,
      provider: record.provider,
      title: record.customTitle ?? record.title ?? 'Session',
      cwd: record.cwd ?? record.projectPath,
      pinnedAt,
    })
  }
  return pins
}

const threadOfRecord = new WeakMap<SessionRecord, SolusThreadShell>()

function rowThread(hostId: string, hostLabel: string, record: SessionRecord): SolusThreadShell {
  const held = threadOfRecord.get(record)
  if (held?.hostId === hostId && held.hostLabel === hostLabel) return held
  const next = { key: threadKey(hostId, record.sessionId), hostId, hostLabel, record }
  threadOfRecord.set(record, next)
  return next
}

function sameHostThreads(previous: HostThreads | null, next: HostThreads): boolean {
  return !!previous && previous.opening === next.opening && previous.threads === next.threads &&
    previous.unlisted === next.unlisted && previous.folders === next.folders &&
    previous.indexing === next.indexing && previous.revision === undefined
}

export function shellHostThreads(hostId: string, hostLabel: string, snapshot: SessionShellSnapshot, previous: HostThreads | null): HostThreads {
  const listed: SolusThreadShell[] = []
  const unlisted: SolusThreadShell[] = []
  const automations = new Map<string, string>()
  for (const { record, automationName } of snapshot.rows) {
    const item = rowThread(hostId, hostLabel, record)
    if (record.listed === false) unlisted.push(item)
    else listed.push(item)
    if (record.startedBy?.kind === 'automation' && automationName !== null) automations.set(record.startedBy.automationId, automationName)
  }
  const nextOpening = {
    pins: shellPins(hostId, snapshot.rows),
    projects: snapshot.projects,
    automations: [...automations].map(([id, name]) => ({ id, name })),
  }
  const next: HostThreads = {
    opening: previous?.opening ? keepEqual(nextOpening, previous.opening) : nextOpening,
    threads: previous && sameItems(listed, previous.threads) ? previous.threads : listed,
    unlisted: previous?.unlisted && sameItems(unlisted, previous.unlisted) ? previous.unlisted : unlisted,
    folders: folderRows(hostId, hostLabel, snapshot.folders, previous?.folders),
    indexing: snapshot.indexing,
  }
  return sameHostThreads(previous, next) ? previous! : next
}

interface HostShell {
  readonly scope: string
  hostLabel: string
  snapshot: SessionShellSnapshot | null
  status: SessionShellStatus
  generation: number
  error: string | null
  request: number
  connection: SessionShellConnection | null
  stopEvents: (() => void) | null
  openedGeneration: number | null
  pending: SessionShellChanges[]
  savedSequence: number | null
  savedEpoch: string | null
  hasDurableChange: boolean
  saveTimer: ReturnType<typeof setTimeout> | undefined
  restore: Promise<SavedSessionShell | null> | null
  completedDays: number | null
}

let lastGeneration = 0

export interface SessionShellsDeps {
  readonly store?: SessionShellStore
  readonly onActivity?: (hostId: string, rows: readonly SessionShellRow[]) => void
  readonly waitForWrite?: () => Promise<void> | undefined
  readonly scope: () => string
  readonly connectionFor: (hostId: string) => SessionShellConnection | null
  readonly completedDays?: () => number
  readonly setTimeoutFn?: typeof setTimeout
  readonly clearTimeoutFn?: typeof clearTimeout
}

export class SessionShells {
  readonly changes = new Listeners()
  private readonly hostChanges = new Set<(hostId: string) => void>()
  private readonly hosts = new Map<string, HostShell>()
  private readonly followed = new Set<string>()
  private readonly setTimeoutFn: typeof setTimeout
  private readonly clearTimeoutFn: typeof clearTimeout

  constructor(private readonly deps: SessionShellsDeps) {
    this.setTimeoutFn = deps.setTimeoutFn ?? setTimeout
    this.clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout
  }

  subscribeHosts(listener: (hostId: string) => void): () => void {
    this.hostChanges.add(listener)
    return () => { this.hostChanges.delete(listener) }
  }

  statusOf = (hostId: string): SessionShellStatus => this.current(hostId)?.status ?? 'empty'

  snapshotOf(hostId: string): SessionShellSnapshot | null {
    return this.current(hostId)?.snapshot ?? null
  }

  savedLabelOf(hostId: string): string | null {
    return this.current(hostId)?.hostLabel ?? null
  }

  errorOf(hostId: string): string | null {
    return this.current(hostId)?.error ?? null
  }

  progressOf(hostId: string): SessionShellProgress {
    const host = this.current(hostId)
    return { status: host?.status ?? 'empty', sequence: host?.snapshot?.cursor.sequence ?? null, generation: host?.generation ?? 0 }
  }

  follows = (hostId: string): boolean => this.followed.has(hostId)

  restoreSync(hostId: string, hostLabel = ''): SessionShellSnapshot | null {
    const host = this.entry(hostId, hostLabel)
    if (host.snapshot) return host.snapshot
    if (!this.deps.store?.loadSync) return null
    let payload: string | null = null
    try {
      payload = this.deps.store.loadSync(hostId, host.scope)
    } catch {
      return null
    }
    if (payload === null || this.hosts.get(hostId) !== host || this.deps.scope() !== host.scope) return null
    const saved = readSaved(payload, host.scope)
    if (!saved) return null
    this.applySaved(host, saved)
    host.restore = Promise.resolve(saved)
    return host.snapshot
  }

  restore(hostId: string, hostLabel = ''): Promise<SessionShellSnapshot | null> {
    const host = this.entry(hostId, hostLabel)
    if (!this.deps.store) return Promise.resolve(null)
    if (!host.restore && this.deps.store.loadSync) {
      const synced = this.restoreSync(hostId, hostLabel)
      if (synced) return Promise.resolve(synced)
    }
    host.restore ??= this.deps.store.load(hostId, host.scope).then(payload => {
      if (payload === null || this.hosts.get(hostId) !== host || this.deps.scope() !== host.scope) return null
      const saved = readSaved(payload, host.scope)
      if (!saved || host.snapshot) return null
      this.applySaved(host, saved)
      return saved
    }, () => null)
    return host.restore.then(saved => saved && this.hosts.get(hostId) === host ? host.snapshot : null)
  }

  private applySaved(host: HostShell, saved: SavedSessionShell): void {
    host.snapshot = saved.snapshot
    host.hostLabel ||= saved.hostLabel
    host.savedSequence = saved.snapshot.cursor.sequence
    host.savedEpoch = saved.snapshot.cursor.epoch
    host.completedDays = saved.completedDays ?? null
    this.keepCompletedWindow(host)
    if (host.status === 'empty') host.status = 'cached'
  }

  followCompletedDays(): void {
    const days = this.deps.completedDays?.()
    if (days === undefined) return
    for (const hostId of this.hosts.keys()) {
      const host = this.current(hostId)
      if (!host || host.completedDays === days) continue
      if (host.snapshot && host.completedDays !== null && days > host.completedDays) {
        if (this.followed.has(hostId) && host.connection?.state.readiness === 'ready') void this.open(hostId, host, true)
        continue
      }
      host.completedDays = days
      if (!this.keepCompletedWindow(host)) continue
      this.notify(hostId)
      this.scheduleSave(hostId, host)
    }
  }

  private settledAfter(): number | null {
    const days = this.deps.completedDays?.()
    return days === undefined ? null : Date.now() - days * DAY_MS
  }

  private keepCompletedWindow(host: HostShell): boolean {
    const settledAfter = this.settledAfter()
    if (settledAfter === null || !host.snapshot) return false
    const kept = withinCompletedWindow(host.snapshot, settledAfter)
    if (kept === host.snapshot) return false
    host.snapshot = kept
    host.savedSequence = null
    host.hasDurableChange = true
    return true
  }

  follow(hostId: string, hostLabel = ''): void {
    this.followed.add(hostId)
    const host = this.entry(hostId, hostLabel)
    if (hostLabel) host.hostLabel = hostLabel
    this.sync(hostId)
  }

  sync(hostId: string): void {
    if (!this.followed.has(hostId)) return
    const host = this.entry(hostId)
    const connection = this.deps.connectionFor(hostId)
    if (connection !== host.connection) {
      host.stopEvents?.()
      host.connection = connection
      host.openedGeneration = null
      host.stopEvents = connection?.events.subscribe('sessionShell.changed', changes => this.receive(hostId, host, connection, changes)) ?? null
    }
    if (!connection || connection.state.readiness !== 'ready') {
      this.disconnect(hostId, host)
      return
    }
    if (host.openedGeneration !== connection.state.sessionGeneration) void this.open(hostId, host)
  }

  reload(hostId: string): void {
    const host = this.current(hostId)
    if (!host || !this.followed.has(hostId) || host.status === 'live' || host.status === 'synchronizing') return
    host.openedGeneration = null
    this.sync(hostId)
  }

  stop(hostId: string): void {
    this.followed.delete(hostId)
    const host = this.hosts.get(hostId)
    if (!host) return
    host.stopEvents?.()
    host.stopEvents = null
    host.connection = null
    this.disconnect(hostId, host)
  }

  forgetHost(hostId: string): void {
    this.stop(hostId)
    const host = this.hosts.get(hostId)
    if (host) this.drop(hostId, host)
    void this.deps.store?.forget(hostId).catch(() => {})
  }

  reset(): void {
    for (const [hostId, host] of [...this.hosts]) {
      host.stopEvents?.()
      this.drop(hostId, host)
    }
    this.followed.clear()
  }

  private drop(hostId: string, host: HostShell): void {
    this.clearTimeoutFn(host.saveTimer)
    host.request++
    this.hosts.delete(hostId)
    this.notify(hostId)
  }

  private current(hostId: string): HostShell | undefined {
    const host = this.hosts.get(hostId)
    return host?.scope === this.deps.scope() ? host : undefined
  }

  private entry(hostId: string, hostLabel = ''): HostShell {
    const scope = this.deps.scope()
    const held = this.hosts.get(hostId)
    if (held?.scope === scope) return held
    if (held) {
      held.stopEvents?.()
      this.clearTimeoutFn(held.saveTimer)
      held.request++
    }
    const host: HostShell = {
      scope, hostLabel, snapshot: null, status: 'empty', generation: 0, error: null, request: 0,
      connection: null, stopEvents: null, openedGeneration: null, pending: [],
      savedSequence: null, savedEpoch: null, hasDurableChange: false, saveTimer: undefined, restore: null, completedDays: null,
    }
    this.hosts.set(hostId, host)
    return host
  }

  private disconnect(hostId: string, host: HostShell): void {
    host.request++
    host.pending = []
    host.openedGeneration = null
    const status = host.snapshot ? 'cached' : 'empty'
    if (host.status === status) return
    host.status = status
    this.notify(hostId)
  }

  private async open(hostId: string, host: HostShell, fresh = false): Promise<void> {
    const connection = host.connection
    if (!connection) return
    const generation = connection.state.sessionGeneration
    const request = ++host.request
    host.openedGeneration = generation
    host.pending = []
    if (host.status !== 'synchronizing') {
      host.status = 'synchronizing'
      this.notify(hostId)
    }
    const isCurrent = () => host.request === request && this.hosts.get(hostId) === host &&
      host.connection === connection && connection.state.sessionGeneration === generation && this.deps.scope() === host.scope
    if (host.restore) await host.restore
    if (!isCurrent()) return
    const days = this.deps.completedDays?.() ?? null
    let answer: SessionShellOpenResult
    try {
      answer = await connection.api.sessionShellOpen(this.openRequest(host, fresh, days))
    } catch (error) {
      if (!isCurrent()) return
      host.error = error instanceof Error ? error.message : String(error)
      host.status = host.snapshot ? 'cached' : 'empty'
      host.pending = []
      this.notify(hostId)
      return
    }
    if (!isCurrent()) return
    if (!this.takeAnswer(host, answer)) {
      void this.open(hostId, host, true)
      return
    }
    this.takeCompletedDays(host, days)
    host.error = null
    host.status = 'live'
    const pending = host.pending.sort((a, b) => a.fromSequence - b.fromSequence)
    host.pending = []
    const gap = pending.some(changes => this.apply(host, changes) === 'gap')
    this.notify(hostId)
    this.scheduleSave(hostId, host)
    if (gap) void this.open(hostId, host)
  }

  private openRequest(host: HostShell, fresh: boolean, days: number | null): SessionShellOpenRequest {
    const isWiderWindow = days !== null && host.completedDays !== null && days > host.completedDays
    const after = fresh || isWiderWindow ? undefined : host.snapshot?.cursor
    return {
      ...(after && { after }),
      ...(days !== null && { settledAfter: Date.now() - days * DAY_MS }),
    }
  }

  private takeCompletedDays(host: HostShell, days: number | null): void {
    if (days !== null) host.completedDays = Math.min(days, this.deps.completedDays?.() ?? days)
    this.keepCompletedWindow(host)
  }

  private takeAnswer(host: HostShell, answer: SessionShellOpenResult): boolean {
    if (answer.kind === 'snapshot') {
      host.snapshot = keepSnapshotRows(answer.snapshot, host.snapshot)
      host.generation = ++lastGeneration
      host.hasDurableChange = true
      return true
    }
    const held = host.snapshot
    if (!held || !sameShellCursor(answer.cursor, held.cursor) || answer.fromSequence > held.cursor.sequence) return false
    host.snapshot = applySessionShellChanges(held, answer)
    if (answer.changes.some(change => change.kind !== 'row.activity')) host.hasDurableChange = true
    if (host.generation === 0) host.generation = ++lastGeneration
    return true
  }

  private receive(hostId: string, host: HostShell, connection: SessionShellConnection, changes: SessionShellChanges): void {
    if (this.hosts.get(hostId) !== host || host.connection !== connection) return
    if (host.status === 'synchronizing') {
      host.pending.push(changes)
      return
    }
    if (host.status !== 'live') return
    const before = host.snapshot
    const activityRows = this.deps.onActivity && changes.changes.every(change => change.kind === 'row.activity') ? [] : undefined
    const result = this.apply(host, changes, activityRows)
    if (result === 'gap') {
      void this.open(hostId, host)
      return
    }
    if (host.snapshot === before) return
    if (activityRows) {
      if (activityRows.length) this.deps.onActivity?.(hostId, activityRows)
      this.changes.notify()
    } else this.notify(hostId)
    this.scheduleSave(hostId, host)
  }

  private apply(host: HostShell, changes: SessionShellChanges, activityRows?: SessionShellRow[]): 'applied' | 'gap' {
    const held = host.snapshot
    if (!held || !sameShellCursor(changes.cursor, held.cursor) || changes.fromSequence > held.cursor.sequence) return 'gap'
    if (changes.cursor.sequence <= held.cursor.sequence) return 'applied'
    host.snapshot = applySessionShellChanges(held, changes, activityRows)
    if (changes.changes.some(change => change.kind !== 'row.activity')) host.hasDurableChange = true
    const settledAfter = this.settledAfter()
    if (settledAfter !== null && changes.changes.some(change => change.kind === 'row.updated' && isBeforeCompletedWindow(change.row, settledAfter))) {
      this.keepCompletedWindow(host)
    }
    return 'applied'
  }

  private scheduleSave(hostId: string, host: HostShell): void {
    if (!this.deps.store || !host.hasDurableChange || host.saveTimer !== undefined) return
    const store = this.deps.store
    const save = () => {
      host.saveTimer = undefined
      if (this.hosts.get(hostId) !== host || this.deps.scope() !== host.scope) return
      if (this.keepCompletedWindow(host)) this.notify(hostId)
      const snapshot = host.snapshot
      if (!snapshot) return
      if (snapshot.indexing && !snapshot.rows.length) return
      if (!host.hasDurableChange) return
      if (host.savedEpoch === snapshot.cursor.epoch && host.savedSequence !== null && snapshot.cursor.sequence <= host.savedSequence) {
        host.hasDurableChange = false
        return
      }
      host.savedEpoch = snapshot.cursor.epoch
      host.savedSequence = snapshot.cursor.sequence
      host.hasDurableChange = false
      const saved: SavedSessionShell = {
        version: 2, scope: host.scope, hostLabel: host.hostLabel, snapshot,
        ...(host.completedDays !== null && { completedDays: host.completedDays }),
      }
      void store.save(hostId, host.scope, JSON.stringify(saved)).catch(() => {})
    }
    host.saveTimer = this.setTimeoutFn(() => {
      const idle = this.deps.waitForWrite?.()
      if (idle) void idle.then(save, save)
      else save()
    }, SAVE_DELAY_MS)
  }

  private notify(hostId: string): void {
    for (const listener of [...this.hostChanges]) listener(hostId)
    this.changes.notify()
  }
}

