import { createHash, randomUUID } from 'node:crypto'
import type { AgentActivity } from '@solus/contracts/agent-activity'
import type { AttentionEntry } from '@solus/contracts/attention-types'
import type { Codebase } from '@solus/contracts/codebases'
import type { HostEvent } from '@solus/contracts/host-events'
import type { SessionShellChange, SessionShellChanges, SessionShellCursor, SessionShellOpenResult, SessionShellRow, SessionShellSnapshot } from '@solus/contracts/session-shell'
import { SESSION_LIST_IDLE_MS } from '@solus/contracts/session-state'
import type { ProjectEntry } from '@solus/contracts/types'
import { WorkspaceRequestError } from '@solus/contracts/solus-api/client'
import { actorFor, ownerKeyOf } from '../../admission/actor'
import { isAnyOrganization, recordScopeOf, type Principal } from '../../admission/principal'
import { createLogger } from '../../logger'
import type { CallerCtx } from '../server'

const log = createLogger('server', 'session-shell.ts')

export const SESSION_SHELL_LOG_LIMIT = 10_000
export const SESSION_SHELL_LOG_AGE_MS = 24 * 60 * 60 * 1000
export const SESSION_SHELL_COALESCE_MS = 80
export const SESSION_SHELL_RETRY_MS = 1_000

export interface SessionShellReads {
  snapshot(caller: CallerCtx): Promise<Omit<SessionShellSnapshot, 'cursor'>>
  sessions(caller: CallerCtx, sessionIds: readonly string[]): Promise<Map<string, SessionShellRow>>
  projects(caller: CallerCtx): Promise<ProjectEntry[]>
  codebases(caller: CallerCtx): Promise<Codebase[] | null>
  indexing(): boolean
}

export interface SessionShellDeps {
  reads: SessionShellReads
  publish(clientId: string, changes: SessionShellChanges): void
  hostProjects(): Promise<readonly Pick<ProjectEntry, 'path'>[]>
  sessionsStartedBy(automationId: string): Promise<string[]>
  sessionsLastActiveBetween(from: number, to: number): Promise<string[]>
  now?: () => number
}

type ShellKey = `session:${string}` | `activity:${string}` | `project:${string}` | 'codebases' | 'indexing'

interface Subscriber {
  caller: CallerCtx
  scopeKey: string
  held: number
  readThrough: number
}

export function sessionShellScopeKey(principal: Principal): string {
  const scope = recordScopeOf(principal)
  const parts = [
    principal.kind,
    ownerKeyOf(actorFor(principal)),
    isAnyOrganization(scope) ? '*' : scope,
    principal.kind === 'org-member' ? [principal.organizationRole, [...principal.teamIds].sort()] : null,
    principal.kind === 'guest' ? [principal.share.resource.kind, principal.share.resource.id] : null,
  ]
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
}

export class SessionShell {
  readonly epoch = randomUUID()
  private sequence = 0
  private droppedThrough = 0
  private readonly log = new Map<ShellKey, { sequence: number; at: number }>()
  private readonly subscribers = new Map<string, Subscriber>()
  private readonly opening = new Map<string, Subscriber>()
  private readonly sentTo = new Map<string, Set<ShellKey>>()
  private readonly rowsHeldBy = new Map<string, Set<string>>()
  private readonly activity = new Map<string, AgentActivity>()
  private attention = new Map<string, string>()
  private projects: Promise<Map<string, string> | null>
  private readonly automationNames = new Map<string, string>()
  private indexing: boolean
  private timer: ReturnType<typeof setTimeout> | null = null
  private flushing: Promise<void> = Promise.resolve()
  private readonly now: () => number
  private idleCheckedThrough: number

  constructor(private readonly deps: SessionShellDeps) {
    this.now = deps.now ?? Date.now
    this.idleCheckedThrough = this.now() - SESSION_LIST_IDLE_MS
    this.indexing = deps.reads.indexing()
    this.projects = this.readHostProjects()
  }

  async open(caller: CallerCtx, after: SessionShellCursor | undefined): Promise<SessionShellOpenResult> {
    this.subscribers.delete(caller.clientId)
    this.trim()
    const scopeKey = sessionShellScopeKey(caller.principal)
    const through = this.sequence
    const cursor = { epoch: this.epoch, scopeKey, sequence: through }
    const subscriber: Subscriber = { caller: followerOf(caller), scopeKey, held: through, readThrough: through }
    this.opening.set(caller.clientId, subscriber)
    if (after && after.epoch === this.epoch && after.scopeKey === scopeKey && after.sequence >= this.droppedThrough && after.sequence <= through) {
      const keys = this.keysAfter(after.sequence, through)
      const changes = keys.length ? await this.changesFor(subscriber, keys) : []
      this.follow(caller.clientId, subscriber)
      return { kind: 'changes', fromSequence: after.sequence, cursor, changes }
    }
    const read = await this.deps.reads.snapshot(caller)
    const sent = this.sentKeys(scopeKey)
    const held = this.rowsHeld(scopeKey)
    for (const row of read.rows) {
      sent.add(`session:${row.record.sessionId}`)
      held.add(row.record.sessionId)
      row.agentActivity = this.activity.get(row.record.sessionId) ?? null
    }
    for (const project of read.projects) sent.add(`project:${project.path}`)
    this.follow(caller.clientId, subscriber)
    return { kind: 'snapshot', snapshot: { cursor, ...read } }
  }

  disconnected(clientId: string): void {
    this.subscribers.delete(clientId)
    this.opening.delete(clientId)
  }

  observe(event: HostEvent): void {
    switch (event.type) {
      case 'session.titleChanged':
      case 'session.forkCreated':
      case 'session.providerChanged':
      case 'session.pullRequestsChanged':
      case 'session.issuesChanged':
      case 'session.stateChanged':
      case 'session.statusChanged':
        this.sessionChanged(event.payload.sessionId)
        break
      case 'session.executionChanged':
        if (!event.payload.toolId) this.sessionChanged(event.payload.sessionId)
        break
      case 'session.activityChanged':
        if (event.payload.activity) this.activity.set(event.payload.sessionId, event.payload.activity)
        else this.activity.delete(event.payload.sessionId)
        this.record(`activity:${event.payload.sessionId}`)
        break
      case 'session.indexChanged':
        for (const sessionId of event.payload.sessionIds) this.sessionChanged(sessionId)
        this.checkIndexing()
        break
      case 'share.changed':
        if (event.payload.resource.kind === 'session') this.sessionChanged(event.payload.resource.id)
        break
      case 'codebases.changed':
        this.record('codebases')
        break
      case 'projects.changed':
        this.projectsChanged()
        break
      case 'automation.changed':
        this.automationChanged(event.payload)
        break
    }
  }

  sessionChanged(sessionId: string): void {
    this.record(`session:${sessionId}`)
    this.checkIndexing()
  }

  attentionChanged(entries: readonly AttentionEntry[]): void {
    const next = new Map(entries.map(entry => [entry.sessionId, JSON.stringify(entry)]))
    for (const [sessionId, entry] of next) if (this.attention.get(sessionId) !== entry) this.sessionChanged(sessionId)
    for (const sessionId of this.attention.keys()) if (!next.has(sessionId)) this.sessionChanged(sessionId)
    this.attention = next
  }

  private automationChanged(change: Extract<HostEvent, { type: 'automation.changed' }>['payload']): void {
    if (change.kind === 'deleted') {
      this.automationNames.delete(change.automationId)
      void this.automationSessionsChanged(change.automationId)
      return
    }
    const { id, name } = change.automation
    const known = this.automationNames.get(id)
    this.automationNames.set(id, name)
    if (change.kind === 'saved' && known !== name) void this.automationSessionsChanged(id)
  }

  private async automationSessionsChanged(automationId: string): Promise<void> {
    try {
      for (const sessionId of await this.deps.sessionsStartedBy(automationId)) this.sessionChanged(sessionId)
    } catch (error) {
      log.warn('session_shell_automation_sessions_failed', { automationId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async checkIdleSessions(): Promise<void> {
    const from = this.idleCheckedThrough
    const to = this.now() - SESSION_LIST_IDLE_MS
    if (to <= from) return
    try {
      const sessionIds = await this.deps.sessionsLastActiveBetween(from, to)
      this.idleCheckedThrough = to
      for (const sessionId of sessionIds) this.sessionChanged(sessionId)
    } catch (error) {
      log.warn('session_shell_idle_check_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  private checkIndexing(): void {
    const indexing = this.deps.reads.indexing()
    if (indexing === this.indexing) return
    this.indexing = indexing
    this.record('indexing')
  }

  private async readHostProjects(): Promise<Map<string, string> | null> {
    try {
      const projects = await this.deps.hostProjects()
      return new Map(projects.map(project => [project.path, JSON.stringify(project)]))
    } catch (error) {
      log.warn('session_shell_projects_read_failed', { error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  private projectsChanged(): void {
    this.projects = this.projects.then(async (previous) => {
      const next = await this.readHostProjects()
      if (!next) return previous
      for (const [path, project] of next) if (previous?.get(path) !== project) this.record(`project:${path}`)
      for (const path of previous?.keys() ?? []) if (!next.has(path)) this.record(`project:${path}`)
      return next
    })
  }

  private record(key: ShellKey): void {
    this.sequence++
    this.log.delete(key)
    this.log.set(key, { sequence: this.sequence, at: this.now() })
    this.trim()
    if (this.subscribers.size) this.scheduleFlush()
  }

  private trim(): void {
    const oldest = this.now() - SESSION_SHELL_LOG_AGE_MS
    for (const [key, entry] of this.log) {
      if (this.log.size <= SESSION_SHELL_LOG_LIMIT && entry.at >= oldest) break
      this.log.delete(key)
      this.droppedThrough = entry.sequence
    }
  }

  private keysAfter(after: number, through: number): ShellKey[] {
    const keys: ShellKey[] = []
    for (const [key, entry] of this.log) if (entry.sequence > after && entry.sequence <= through) keys.push(key)
    return keys
  }

  private rowsHeld(scopeKey: string): Set<string> {
    let held = this.rowsHeldBy.get(scopeKey)
    if (!held) this.rowsHeldBy.set(scopeKey, held = new Set())
    return held
  }

  private sentKeys(scopeKey: string): Set<ShellKey> {
    let sent = this.sentTo.get(scopeKey)
    if (!sent) this.sentTo.set(scopeKey, sent = new Set())
    return sent
  }

  private async changesFor(subscriber: Subscriber, keys: readonly ShellKey[]): Promise<SessionShellChange[]> {
    const { caller, scopeKey } = subscriber
    const sessionIds = keys.flatMap(key => key.startsWith('session:') ? [key.slice('session:'.length)] : [])
    const readsRow = new Set(sessionIds)
    const hasProjects = keys.some(key => key.startsWith('project:'))
    const [rows, projects, codebases] = await Promise.all([
      sessionIds.length ? this.deps.reads.sessions(caller, sessionIds) : null,
      hasProjects ? this.deps.reads.projects(caller) : null,
      keys.includes('codebases') ? this.deps.reads.codebases(caller) : null,
    ])
    const projectByPath = new Map(projects?.map(project => [project.path, project]))
    const sent = this.sentKeys(scopeKey)
    const held = this.rowsHeld(scopeKey)
    const changes: SessionShellChange[] = []
    for (const key of keys) {
      if (key === 'codebases') {
        if (codebases) changes.push({ kind: 'codebases.updated', codebases })
      } else if (key === 'indexing') {
        changes.push({ kind: 'indexing.changed', indexing: this.deps.reads.indexing() })
      } else if (key.startsWith('activity:')) {
        const sessionId = key.slice('activity:'.length)
        if (held.has(sessionId) && !readsRow.has(sessionId)) {
          changes.push({ kind: 'row.activity', sessionId, agentActivity: this.activity.get(sessionId) ?? null })
        }
      } else if (key.startsWith('session:')) {
        const sessionId = key.slice('session:'.length)
        const row = rows?.get(sessionId)
        if (row) {
          sent.add(key)
          held.add(sessionId)
          changes.push({ kind: 'row.updated', row: { ...row, agentActivity: this.activity.get(sessionId) ?? null } })
        } else {
          held.delete(sessionId)
          if (sent.has(key)) changes.push({ kind: 'row.removed', sessionId })
        }
      } else {
        const path = key.slice('project:'.length)
        const project = projectByPath.get(path)
        if (project) {
          sent.add(key)
          changes.push({ kind: 'project.updated', project })
        } else if (sent.has(key)) {
          changes.push({ kind: 'project.removed', path })
        }
      }
    }
    return changes
  }

  private follow(clientId: string, subscriber: Subscriber): void {
    if (this.opening.get(clientId) !== subscriber) return
    this.opening.delete(clientId)
    this.subscribers.set(clientId, subscriber)
    if (this.sequence > subscriber.readThrough) this.scheduleFlush()
  }

  private scheduleFlush(delayMs = SESSION_SHELL_COALESCE_MS): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flushing = this.flushing.then(() => this.flush())
    }, delayMs)
  }

  private async flush(): Promise<void> {
    const through = this.sequence
    const reads = new Map<string, Promise<SessionShellChange[]>>()
    await Promise.all([...this.subscribers].map(async ([clientId, subscriber]) => {
      if (subscriber.readThrough >= through) return
      if (subscriber.readThrough < this.droppedThrough) {
        this.subscribers.delete(clientId)
        this.deps.publish(clientId, { fromSequence: through, cursor: { epoch: this.epoch, scopeKey: subscriber.scopeKey, sequence: through }, changes: [] })
        return
      }
      let changes: SessionShellChange[]
      try {
        const readKey = `${subscriber.scopeKey}\0${subscriber.readThrough}`
        let read = reads.get(readKey)
        if (!read) reads.set(readKey, read = this.changesFor(subscriber, this.keysAfter(subscriber.readThrough, through)))
        changes = await read
      } catch (error) {
        log.warn('session_shell_changes_failed', { clientId, error: error instanceof Error ? error.message : String(error) })
        if (error instanceof WorkspaceRequestError && (error.status === 429 || error.status === 503)) {
          this.scheduleFlush(error.retryAfter ? error.retryAfter * 1000 : SESSION_SHELL_RETRY_MS)
        }
        return
      }
      if (this.subscribers.get(clientId) !== subscriber) return
      subscriber.readThrough = through
      if (!changes.length) return
      const fromSequence = subscriber.held
      subscriber.held = through
      this.deps.publish(clientId, { fromSequence, cursor: { epoch: this.epoch, scopeKey: subscriber.scopeKey, sequence: through }, changes })
    }))
  }
}

function followerOf(caller: CallerCtx): CallerCtx {
  const { abortSignal: _abortSignal, renewAccess: _renewAccess, ...follower } = caller
  return follower
}
