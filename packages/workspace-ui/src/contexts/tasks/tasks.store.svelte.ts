import type { TaskInvolvement } from '@solus/contracts/task-data'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostKey, splitHostKey } from '@solus/client-core/host-key'
import type { SessionStatus } from '@solus/contracts/types'
import { attemptServerId } from '../../lib/sessionUtils'
import { hosts } from '../hosts/hosts.svelte'
import type {
  PrepareSessionIssueRequest,
  PrepareSessionIssueResult,
  IssueAssigneeCandidate,
  IssueCreateInput,
  IssueForSessionResult,
  IssueLinkTarget,
  IssueLinkedIssue,
  IssueSessionLink,
  IssueList,
  IssueSummary,
} from '@solus/contracts/task-types'
import { MAX_SIDEBAR_ISSUE_IDS } from '@solus/contracts/task-types'
import { Issue } from './task.svelte'
import { sessionTasksInOrder } from './task-links'
import { taskHostId, issueSourcesStore } from './task-sources.store.svelte'
import { issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'

const INVALIDATION_DEBOUNCE_MS = 100
const TASK_DELETE_CONCURRENCY = 8

export function isAgentRunningStatus(status: SessionStatus | undefined): boolean {
  return status === 'running' || status === 'connecting'
}

export function linkTargetKey(target: IssueLinkTarget): string {
  return `${target.kind}:${target.targetScope}:${target.targetKey}`
}

function splitLinkTargetKey(key: string): [IssueLinkTarget['kind'], string, string] {
  const first = key.indexOf(':')
  const last = key.lastIndexOf(':')
  const kind = key.slice(0, first) as IssueLinkTarget['kind']
  return [kind, key.slice(first + 1, last), key.slice(last + 1)]
}

export class IssuesStore {
  private readonly checkedWorkerTitles = new Set<string>()

  async repairWorkerTitles(taskId: string, links: IssueSessionLink[]): Promise<void> {
    const taskServerId = this.get(taskId).serverId
    const candidates = links.flatMap((link) => {
      const serverId = attemptServerId({ link, taskServerId })
      if (!serverId) return []
      const key = `${serverId}:${link.sessionId}`
      if (this.checkedWorkerTitles.has(key)) return []
      return [{ link, serverId }]
    }).slice(0, 20)
    for (const { link, serverId } of candidates) this.checkedWorkerTitles.add(`${serverId}:${link.sessionId}`)
    for (let index = 0; index < candidates.length; index += 2) {
      await Promise.all(candidates.slice(index, index + 2).map(async ({ link, serverId }) => {
        try {
          const title = await serverConnections.apiFor(serverId).ensureBackgroundSessionTitle(link.sessionId)
          if (!title || title === link.sessionTitle) return
          if (taskServerId && taskServerId !== serverId) {
            await serverConnections.apiFor(taskServerId).setSessionTitle(link.sessionId, title, 'generated', undefined, false)
          }
          await this.refreshSessionBinding(link.sessionId, taskServerId ?? serverId)
        } catch {
          this.checkedWorkerTitles.delete(`${serverId}:${link.sessionId}`)
        }
      }))
    }
  }
  loading = $state(false)
  loaded = $state(false)
  error = $state<string | null>(null)

  private readonly byId = new Map<string, Issue>()

  private listedTasks = $state<Issue[]>([])

  private readonly listedTaskIdsByHost = new Map<string, Set<string>>()
  private readonly attachedTaskIdsByHost = new Map<string, Set<string>>()

  get tasks(): Issue[] {
    return this.listedTasks
  }

  private list(task: Issue): void {
    if (!this.listedTasks.some((row) => row.id === task.id)) this.listedTasks.push(task)
  }

  private assigneeCandidatesByTarget = new SvelteMap<string, IssueAssigneeCandidate[]>()
  private assigneeCandidatesLoadingByTarget = new SvelteMap<string, boolean>()
  private assigneeCandidatesErrorByTarget = new SvelteMap<string, string>()

  taskIdsBySessionId = new SvelteMap<string, readonly string[]>()
  private runningSessionKeys = new SvelteSet<string>()
  linkedTasksByTarget = new SvelteMap<string, IssueLinkedIssue[]>()
  private hostByLinkTargetKey = new Map<string, string>()
  private linkedTargetLoads = new Map<string, Promise<void>>()
  private linkedTargetGenerations = new Map<string, number>()
  private loadPromise: Promise<void> | null = null
  private readonly sessionTaskReads = new Map<string, { running: Promise<Issue | null | undefined>; queued: Promise<Issue | null | undefined> | null }>()
  private assigneeCandidateLoads = new Map<string, Promise<IssueAssigneeCandidate[]>>()
  private invalidationTimer: ReturnType<typeof setTimeout> | null = null
  private pendingInvalidations = new Map<string, Set<string> | null>()
  private wholeListGeneration = 0
  private subscribedServerIds = new Set<string>()
  private hostGeneration = 0
  private readonly revisionByServerId = new Map<string, string>()

  constructor() {
    issueSourcesStore.start()
    for (const serverId of serverConnections.serverIds()) {
      this.watchHost(serverId)
    }
    serverConnections.onConnectionCreated((connection) => {
      if (this.subscribedServerIds.has(connection.serverId)) return
      this.watchHost(connection.serverId)
      this.hostGeneration++
      void this.load()
    })
    serverConnections.onReadinessChange((serverId, readiness) => {
      if (readiness !== 'ready') {
        this.forgetRunningSessions(serverId)
        return
      }
      void this.reloadHost(serverId)
    })
    queueMicrotask(() => void this.ensureLoaded())
  }

  private watchHost(serverId: string): void {
    this.subscribedServerIds.add(serverId)
    serverConnections.eventsFor(serverId).subscribe('issues.invalidated', (event) => {
      const named = this.pendingInvalidations.get(serverId)
      if (!event.issueId) this.pendingInvalidations.set(serverId, null)
      else if (named) named.add(event.issueId)
      else if (named === undefined) this.pendingInvalidations.set(serverId, new Set([event.issueId]))
      if (this.invalidationTimer) clearTimeout(this.invalidationTimer)
      this.invalidationTimer = setTimeout(() => {
        this.invalidationTimer = null
        this.applyInvalidations()
      }, INVALIDATION_DEBOUNCE_MS)
    })
    serverConnections.eventsFor(serverId).subscribe('session.statusChanged', (event) => {
      const key = hostKey(serverId, event.sessionId)
      if (isAgentRunningStatus(event.status)) this.runningSessionKeys.add(key)
      else this.runningSessionKeys.delete(key)
    })
  }

  private applyInvalidations(): void {
    const pending = [...this.pendingInvalidations]
    this.pendingInvalidations.clear()
    const readsWholeList = pending.some(([, taskIds]) => !taskIds || taskIds.size > MAX_SIDEBAR_ISSUE_IDS)
    if (readsWholeList) void this.load()
    else for (const [serverId, taskIds] of pending) if (taskIds) void this.refreshTasks(serverId, [...taskIds])
    const changedIds = readsWholeList ? null : new Set(pending.flatMap(([, taskIds]) => [...taskIds ?? []]))
    for (const task of this.byId.values()) {
      if (task.isDetailWatched && (!changedIds || changedIds.has(task.id))) void task.loadDetails({ cached: true })
    }
    for (const [serverId] of pending) void this.refreshLinkedTasks(serverId)
  }

  private async reloadHost(serverId: string): Promise<void> {
    if (this.loadPromise) {
      this.hostGeneration++
      return
    }
    if (!this.loaded || this.error) {
      await this.load()
      return
    }
    if (!hosts.hasCollaboration(serverId)) return
    const generation = this.wholeListGeneration
    const since = this.revisionByServerId.get(serverId)
    let snapshot: IssueList
    try {
      const api = serverConnections.apiFor(serverId)
      snapshot = await (since ? api.issuesList({ since }) : api.issuesList())
    } catch (err) {
      console.error('tasks sidebar host read failed', serverId, err)
      return
    }
    if (generation !== this.wholeListGeneration) return
    if (snapshot.changedTaskIds) {
      this.applyTaskRows(serverId, snapshot.changedTaskIds, snapshot)
    } else {
      this.applyTaskRows(serverId, this.wholeAnswerTaskIds(serverId, snapshot), snapshot)
    }
    if (snapshot.revision) this.revisionByServerId.set(serverId, snapshot.revision)
    else this.revisionByServerId.delete(serverId)
  }

  private async refreshTasks(serverId: string, taskIds: string[]): Promise<void> {
    await (this.loadPromise ?? this.ensureLoaded())
    const generation = this.wholeListGeneration
    let snapshot: IssueList
    try {
      snapshot = await serverConnections.apiFor(serverId).issuesList({ issueIds: taskIds })
    } catch (err) {
      console.error('tasks sidebar narrowed read failed', serverId, err)
      void this.load()
      return
    }
    if (generation !== this.wholeListGeneration) return
    this.applyTaskRows(serverId, taskIds, snapshot)
  }

  private wholeAnswerTaskIds(serverId: string, snapshot: IssueList): string[] {
    return [...new Set([
      ...snapshot.tasks.map((record) => record.id),
      ...Object.keys(snapshot.sessionsByTask),
      ...Object.keys(snapshot.prLinkListsByTask ?? {}),
      ...(this.listedTaskIdsByHost.get(serverId) ?? []),
      ...(this.attachedTaskIdsByHost.get(serverId) ?? []),
    ])]
  }

  private applyTaskRows(serverId: string, taskIds: string[], snapshot: IssueList): void {
    const listed = this.taskIdsOn(this.listedTaskIdsByHost, serverId)
    const attached = this.taskIdsOn(this.attachedTaskIdsByHost, serverId)
    const answered = this.applyTaskRecords(serverId, snapshot.tasks)
    const prLinkLists = snapshot.prLinkListsByTask ?? {}
    for (const taskId of taskIds) {
      const sessions = snapshot.sessionsByTask[taskId] ?? []
      const prLinks = prLinkLists[taskId] ?? []
      const hasAttachments = sessions.length > 0 || prLinks.length > 0
      const task = answered.has(taskId) || hasAttachments ? this.get(taskId) : this.byId.get(taskId)
      if (!task) continue
      if (hasAttachments || attached.has(taskId)) task.applyHostAttachments(serverId, sessions, prLinks)
      if (hasAttachments) attached.add(taskId)
      else attached.delete(taskId)
      if (answered.has(taskId) || !listed.delete(taskId)) continue
      const otherServerId = this.hostListing(taskId)
      if (otherServerId) {
        if (task.serverId === serverId) task.serverId = otherServerId
        continue
      }
      const index = this.listedTasks.indexOf(task)
      if (index !== -1) this.listedTasks.splice(index, 1)
    }
  }

  private applyTaskRecords(serverId: string, records: IssueSummary[]): Set<string> {
    const listed = this.taskIdsOn(this.listedTaskIdsByHost, serverId)
    const answered = new Set<string>()
    for (const record of records) {
      const task = this.get(record.id)
      answered.add(record.id)
      listed.add(record.id)
      if (!task.serverId || !this.listedTaskIdsByHost.get(task.serverId)?.has(task.id)
        || this.hostRank(serverId) < this.hostRank(task.serverId)) {
        task.serverId = serverId
      }
      if (task.serverId === serverId) task.hydrate(record)
      if (!task.hiddenForUndo) this.list(task)
    }
    return answered
  }

  private taskIdsOn(byHost: Map<string, Set<string>>, serverId: string): Set<string> {
    let taskIds = byHost.get(serverId)
    if (!taskIds) byHost.set(serverId, (taskIds = new Set()))
    return taskIds
  }

  private hostRank(serverId: string): number {
    const index = serverConnections.serverIds().indexOf(serverId)
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }

  private hostListing(taskId: string): string | undefined {
    return serverConnections.serverIds()
      .find((serverId) => this.listedTaskIdsByHost.get(serverId)?.has(taskId))
  }

  taskReadHosts(): string[] {
    return serverConnections.serverIds().filter(
      (serverId) => serverConnections.readinessFor(serverId).readiness === 'ready' && hosts.hasExecution(serverId),
    )
  }

  isSessionRunning(serverId: string | null | undefined, sessionId: string): boolean {
    return !!serverId && this.runningSessionKeys.has(hostKey(serverId, sessionId))
  }

  isAttemptRunning(
    link: Pick<IssueSessionLink, 'sessionId' | 'executionServerId'>,
    taskServerId: string | null,
    openSessionFor: (sessionId: string, serverId: string | undefined) => { status: SessionStatus } | undefined,
  ): boolean {
    const serverId = attemptServerId({ link, taskServerId })
    const open = openSessionFor(link.sessionId, serverId ?? undefined)
    return open ? isAgentRunningStatus(open.status) : this.isSessionRunning(serverId, link.sessionId)
  }

  private forgetRunningSessions(serverId: string): void {
    for (const key of [...this.runningSessionKeys]) {
      if (splitHostKey(key).serverId === serverId) this.runningSessionKeys.delete(key)
    }
  }


  linkedTasksFor(target: IssueLinkTarget): IssueLinkedIssue[] | undefined {
    return this.linkedTasksByTarget.get(linkTargetKey(target))
  }

  async ensureLinkedTasks(targets: IssueLinkTarget[], serverId?: string): Promise<void> {
    const host = serverId ?? serverConnections.defaultServerId()
    if (!host) return
    const missing = targets.filter((target) => {
      const key = linkTargetKey(target)
      return !this.linkedTasksByTarget.has(key) && !this.linkedTargetLoads.has(key)
    })
    if (!missing.length) return
    await this.readLinkedTasks(missing, host)
  }

  private async refreshLinkedTasks(serverId: string): Promise<void> {
    const targets: IssueLinkTarget[] = []
    for (const [key, host] of this.hostByLinkTargetKey) {
      if (host !== serverId) continue
      const [kind, targetScope, targetKey] = splitLinkTargetKey(key)
      targets.push({ kind, targetScope, targetKey })
    }
    if (targets.length) await this.readLinkedTasks(targets, serverId)
  }

  private async readLinkedTasks(targets: IssueLinkTarget[], serverId: string): Promise<void> {
    const generations = new Map<string, number>()
    for (const target of targets) {
      const key = linkTargetKey(target)
      const generation = (this.linkedTargetGenerations.get(key) ?? 0) + 1
      this.linkedTargetGenerations.set(key, generation)
      generations.set(key, generation)
    }
    const load = (async () => {
      try {
        const linked = await serverConnections.apiFor(serverId).issuesLinkedTo(targets)
        const byKey = new Map<string, IssueLinkedIssue[]>()
        for (const target of targets) byKey.set(linkTargetKey(target), [])
        for (const edge of linked) byKey.get(linkTargetKey(edge))?.push(edge)
        for (const [key, edges] of byKey) {
          if (this.linkedTargetGenerations.get(key) !== generations.get(key)) continue
          this.linkedTasksByTarget.set(key, edges)
          this.hostByLinkTargetKey.set(key, serverId)
        }
      } catch (error) {
        console.warn('[Solus] Linked-task read failed.', error)
      } finally {
        for (const target of targets) this.linkedTargetLoads.delete(linkTargetKey(target))
      }
    })()
    for (const target of targets) this.linkedTargetLoads.set(linkTargetKey(target), load)
    await load
  }

  noteLinked(target: IssueLinkTarget, task: Issue): void {
    const key = linkTargetKey(target)
    const edges = this.linkedTasksByTarget.get(key)
    if (!edges) return
    if (edges.some((edge) => edge.issueId === task.id)) return
    this.linkedTargetGenerations.set(key, (this.linkedTargetGenerations.get(key) ?? 0) + 1)
    this.linkedTasksByTarget.set(key, [{
      ...target,
      issueId: task.id,
      title: task.title,
      category: task.category,
      reference: task.reference,
    }, ...edges])
  }

  noteUnlinked(target: IssueLinkTarget, taskId: string): void {
    const key = linkTargetKey(target)
    const edges = this.linkedTasksByTarget.get(key)
    if (!edges) return
    const index = edges.findIndex((edge) => edge.issueId === taskId)
    if (index === -1) return
    this.linkedTargetGenerations.set(key, (this.linkedTargetGenerations.get(key) ?? 0) + 1)
    this.linkedTasksByTarget.set(key, edges.filter((edge) => edge.issueId !== taskId))
  }


  get(id: string): Issue {
    const existing = this.byId.get(id)
    if (existing) return existing
    const created = new Issue(this, id)
    this.byId.set(id, created)
    return created
  }

  peek(id: string | null | undefined): Issue | null {
    const task = id ? this.byId.get(id) : undefined
    if (task) return task.isKnown ? task : null
    void this.knownTaskCount
    return null
  }

  private knownTaskCount = $state(0)

  noteTaskKnown(): void {
    this.knownTaskCount++
  }

  get knownLabels(): string[] {
    return Array.from(new Set(this.tasks.flatMap((task) => task.labels))).sort((a, b) => a.localeCompare(b))
  }

  tasksForSession(sessionId: string | null | undefined): Issue[] {
    if (!sessionId) return []
    const tasks = (this.taskIdsBySessionId.get(sessionId) ?? []).flatMap((taskId) => this.peek(taskId) ?? [])
    return tasks.length > 1 ? sessionTasksInOrder(sessionId, tasks) : tasks
  }

  taskForSession(sessionId: string | null | undefined): Issue | null {
    return this.tasksForSession(sessionId)[0] ?? null
  }

  assigneeCandidates(target: IssueAssigneeTarget | null | undefined): IssueAssigneeCandidate[] {
    return target ? (this.assigneeCandidatesByTarget.get(assigneeTargetKey(target)) ?? []) : []
  }

  assigneeCandidatesLoading(target: IssueAssigneeTarget | null | undefined): boolean {
    return !!target && this.assigneeCandidatesLoadingByTarget.get(assigneeTargetKey(target)) === true
  }

  assigneeCandidatesError(target: IssueAssigneeTarget | null | undefined): string | null {
    return target ? (this.assigneeCandidatesErrorByTarget.get(assigneeTargetKey(target)) ?? null) : null
  }

  loadAssigneeCandidates(target: IssueAssigneeTarget, opts: { force?: boolean } = {}): Promise<IssueAssigneeCandidate[]> {
    const key = assigneeTargetKey(target)
    const held = this.assigneeCandidatesByTarget.get(key)
    if (!opts.force && held) return Promise.resolve(held)
    const pending = this.assigneeCandidateLoads.get(key)
    if (pending) return pending
    this.assigneeCandidatesLoadingByTarget.set(key, true)
    this.assigneeCandidatesErrorByTarget.delete(key)
    const load = (async () => {
      try {
        const serverId = 'issueId' in target ? await this.get(target.issueId).ownerHost() : taskHostId()
        if (!serverId) throw new Error('No connected host can read this task source.')
        const candidates = await serverConnections.apiFor(serverId).issuesListAssigneeCandidates(target)
        this.assigneeCandidatesByTarget.set(key, candidates)
        return candidates
      } catch (error) {
        this.assigneeCandidatesErrorByTarget.set(key, error instanceof Error ? error.message : String(error))
        throw error
      } finally {
        this.assigneeCandidatesLoadingByTarget.set(key, false)
        this.assigneeCandidateLoads.delete(key)
      }
    })()
    this.assigneeCandidateLoads.set(key, load)
    return load
  }

  async searchAssignees(issueId: string, query: string): Promise<IssueAssigneeCandidate[]> {
    const serverId = await this.get(issueId).ownerHost()
    if (!serverId) throw new Error('No connected host can read this task source.')
    return serverConnections.apiFor(serverId).issuesListAssigneeCandidates({ issueId, query })
  }


  ensureLoaded(): Promise<void> {
    if (this.loaded && !this.error) return Promise.resolve()
    return this.loadPromise ?? this.load()
  }

  async load(): Promise<void> {
    if (this.loadPromise) return this.loadPromise
    this.loading = true
    this.error = null
    this.wholeListGeneration++
    const load = (async () => {
      try {
        while (true) {
          const hostGeneration = this.hostGeneration
          const serverIds = serverConnections.serverIds().filter(
            (serverId) => serverConnections.readinessFor(serverId).readiness === 'ready' && hosts.hasCollaboration(serverId),
          )
          const snapshots = await Promise.all(
            serverIds.map(async (serverId) => {
              try {
                const snapshot = await serverConnections.apiFor(serverId).issuesList()
                this.applyHostSnapshot(serverId, snapshot)
                this.loaded = true
                return { serverId }
              } catch (err) {
                console.error('tasks sidebar snapshot load failed', serverId, err)
                return { serverId, error: err }
              }
            }),
          )
          this.loaded = true
          if (hostGeneration !== this.hostGeneration) continue

          const failed = snapshots.filter((entry) => 'error' in entry)
          this.error = failed.length
            ? `Couldn't read issues from ${failed.length} host${failed.length === 1 ? '' : 's'}.`
            : null
          break
        }
      } catch (err) {
        console.error('tasks sidebar snapshot load failed', err)
        this.error = err instanceof Error ? err.message : String(err)
        this.loaded = true
      } finally {
        this.loading = false
        this.loadPromise = null
      }
    })()
    this.loadPromise = load
    return load
  }

  private applyHostSnapshot(serverId: string, snapshot: IssueList): void {
    this.applyTaskRows(serverId, this.wholeAnswerTaskIds(serverId, snapshot), snapshot)
    if (snapshot.revision) this.revisionByServerId.set(serverId, snapshot.revision)
    else this.revisionByServerId.delete(serverId)
  }

  async search(query: string, involvement?: TaskInvolvement): Promise<Issue[]> {
    const serverId = taskHostId()
    if (!serverId) throw new Error('No connected machine runs agents, so no machine can search GitHub or Jira.')
    const configured = issueSourcesStore.configured
    const sources = involvement === 'mentioned' ? configured.filter((source) => source.kind === 'github-repo' || source.kind === 'github-project') : configured
    const found = await serverConnections.apiFor(serverId).issuesSearch(sources, query, involvement)
    return found.map((record) => {
      const task = this.get(record.id)
      return task.hydrate(record, task.serverId ? undefined : serverId)
    })
  }


  async ensureSessionBinding(sessionId: string, serverId?: string): Promise<Issue | null> {
    await (this.loadPromise ?? this.ensureLoaded())
    const existing = this.taskForSession(sessionId)
    const hydrated = await this.hydrateSessionTask(sessionId, serverId)
    if (hydrated) return hydrated
    if (hydrated === null || existing) return existing
    await this.load()
    return this.taskForSession(sessionId)
  }

  private hydrateSessionTask(sessionId: string, serverId?: string): Promise<Issue | null | undefined> {
    const ownerServerId = serverId ?? serverConnections.defaultServerId()
    if (!ownerServerId) return Promise.resolve(undefined)
    const key = `${ownerServerId}|${sessionId}`
    const held = this.sessionTaskReads.get(key)
    if (held) return held.queued ??= held.running.then(() => this.hydrateSessionTask(sessionId, ownerServerId))
    const running = this.readSessionTask(sessionId, ownerServerId).finally(() => {
      if (this.sessionTaskReads.get(key)?.running === running) this.sessionTaskReads.delete(key)
    })
    this.sessionTaskReads.set(key, { running, queued: null })
    return running
  }

  private async readSessionTask(sessionId: string, ownerServerId: string): Promise<Issue | null | undefined> {
    const api = serverConnections.apiFor(ownerServerId)
    const found = await api.issuesOfSession(sessionId).catch(() => undefined)
    if (found === undefined) return undefined
    const tasks = found.map((result) => this.applySessionTask(sessionId, result, ownerServerId))
    return tasks.length ? this.taskForSession(sessionId) : null
  }

  private applySessionTask(sessionId: string, found: IssueForSessionResult, serverId: string): Issue {
    const task = this.get(found.task.id)
    task.hydrate(found.task, this.readHostFor(task, serverId))
    task.bindSession(sessionId)
    for (const link of found.attempts) task.applySessionLink(serverId, link)
    this.taskIdsOn(this.attachedTaskIdsByHost, serverId).add(task.id)
    return task
  }

  private readHostFor(task: Issue, serverId: string): string | undefined {
    return !task.serverId && hosts.hasExecution(serverId) ? serverId : undefined
  }

  async refreshSessionBinding(sessionId: string, serverId?: string): Promise<Issue | null> {
    await (this.loadPromise ?? this.ensureLoaded())
    const hydrated = await this.hydrateSessionTask(sessionId, serverId)
    return hydrated ?? this.taskForSession(sessionId)
  }

  async create(input: IssueCreateInput): Promise<Issue> {
    const serverId = taskHostId()
    if (!serverId) throw new Error('No connected machine runs agents, so no machine can create the task.')
    const created = await serverConnections.apiFor(serverId).issuesCreate(input)
    const task = this.get(created.id).hydrate(created, serverId)
    this.taskIdsOn(this.listedTaskIdsByHost, serverId).add(task.id)
    this.list(task)
    return task
  }

  async prepareForSession(
    serverId: string,
    input: PrepareSessionIssueRequest,
  ): Promise<PrepareSessionIssueResult> {
    const result = await serverConnections.apiFor(serverId).issuesPrepareForSession(input)
    if (result.task) {
      const task = this.get(result.task.id)
      task.hydrate(result.task, this.readHostFor(task, serverId))
    }
    return result
  }


  softRemove(ids: string[]): Issue[] {
    const wanted = new Set(ids)
    const removed: Issue[] = []
    for (let index = this.listedTasks.length - 1; index >= 0; index--) {
      const task = this.listedTasks[index]
      if (!wanted.has(task.id)) continue
      task.hideForUndo()
      removed.unshift(task)
      this.listedTasks.splice(index, 1)
    }
    return removed
  }

  restorePending(pending: Issue[]): void {
    if (!pending.length) return
    for (const task of pending) {
      task.restore()
      this.list(task)
    }
    this.listedTasks.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async commitPending(pending: Issue[]): Promise<void> {
    const failureByIndex = new Map<number, unknown>()
    let nextIndex = 0
    const workers = Array.from(
      { length: Math.min(TASK_DELETE_CONCURRENCY, pending.length) },
      async () => {
        while (nextIndex < pending.length) {
          const index = nextIndex++
          try {
            await pending[index].delete()
          } catch (reason) {
            failureByIndex.set(index, reason)
          }
        }
      },
    )
    await Promise.all(workers)
    const failed = pending.filter((_, index) => failureByIndex.has(index))
    if (failed.length) {
      this.restorePending(failed)
      const firstFailureIndex = pending.findIndex((_, index) => failureByIndex.has(index))
      throw failureByIndex.get(firstFailureIndex) ?? new Error('Delete failed')
    }
  }
}

export type IssueAssigneeTarget =
  | { issueId: string }
  | { source: IssueSource }

function assigneeTargetKey(target: IssueAssigneeTarget): string {
  return 'issueId' in target ? `task:${target.issueId}` : `source:${issueSourceKey(target.source)}`
}
