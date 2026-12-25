import { TaskDataStore } from '@solus/client-core/task-data'










import { SvelteMap } from 'svelte/reactivity'
import { serverConnections } from '@solus/client-core/server-connections'
import type { HostApi } from '@solus/client-core/host-api'
import type {
  SessionExecutionHost,
  Issue as TaskRecord,
  IssueAttachments,
  IssueDetails,
  IssueCommentInput,
  IssueEpic,
  IssueField,
  IssueKind,
  IssueLink,
  IssueLinkInput,
  IssueLinkKind,
  IssueMoveTarget,
  IssuePlacement,
  IssuePr,
  IssuePriority,
  IssueProviderId,
  IssueSessionLink,
  IssueSidebarPrLink,
  IssueSnapshot,
  IssueState,
  IssueSummary,
  IssueUpdatePatch,
} from '@solus/contracts/task-types'
import type { IssueStatusCategory } from '@solus/contracts/task-sources'
import { sameEpic, samePlacements, samePr, samePrLinks, sameStrings } from './task-reconcile'
import { hostOfSessionLink, mergePrLinks, mergeSessionLinks } from './task-links'
import type { IssuesStore } from './tasks.store.svelte'

export class Issue implements TaskRecord {

  readonly id: string
  providerId = $state<IssueProviderId>('github')
  kind = $state<IssueKind>('issue')
  reference = $state<string | undefined>()
  title = $state('')
  body = $state('')
  url = $state<string | null>(null)
  state = $state<IssueState>({ name: '', category: 'open' })
  category = $state<IssueStatusCategory>('open')
  placements = $state<IssuePlacement[]>([])
  assignees = $state<TaskRecord['assignees']>([])
  assignee = $state<string | undefined>()
  assigneeAvatarUrl = $state<string | undefined>()
  author = $state<TaskRecord['author']>()
  commentCount = $state<number | undefined>()
  labels = $state<string[]>([])
  epic = $state<IssueEpic | undefined>()
  dueDate = $state<string | undefined>()
  priority = $state<IssuePriority | undefined>()
  pr = $state<IssuePr | undefined>()
  writableFields = $state<IssueField[]>([])
  createdAt = $state<number | undefined>()
  updatedAt = $state(0)
  lastReadAt = $state<number | undefined>()


  readonly data: TaskDataStore
  readonly #store: IssuesStore

  #known = $state(false)

  #hasBody = $state(false)

  #serverId = $state<string | null>(null)

  #details = $state<IssueDetails | null>(null)
  #sessionsByHost = new SvelteMap<string, IssueSessionLink[]>()
  #prLinksByHost = new SvelteMap<string, IssueSidebarPrLink[]>()
  #attachmentHosts = new Map<string, string>()
  #hiddenForUndo = $state(false)
  #detailLoad: Promise<IssueDetails> | null = null

  #watchCount = 0

  constructor(store: IssuesStore, id: string) {
    this.#store = store
    this.id = id
    this.data = new TaskDataStore(id, () => {
      if (!this.serverId) throw new Error('The task host is disconnected.')
      return serverConnections.apiFor(this.serverId)
    })
  }


  get isKnown(): boolean {
    return this.#known
  }

  /** A list row has no body, so `body` is empty until a full record arrives. */
  get hasBody(): boolean {
    return this.#hasBody
  }

  get serverId(): string | null {
    return this.#serverId
  }

  set serverId(serverId: string | null) {
    if (this.#serverId === serverId) return
    this.#serverId = serverId
    this.data.reset()
  }

  get hiddenForUndo(): boolean {
    return this.#hiddenForUndo
  }

  get details(): IssueDetails | null {
    return this.#details
  }

  readonly sessions: IssueSessionLink[] = $derived(
    mergeSessionLinks(this.#sessionsByHost, this.#hostOrder()),
  )

  readonly prLinks: IssueSidebarPrLink[] = $derived.by(() => {
    const links = mergePrLinks(this.#prLinksByHost, this.#hostOrder())
    if (links.length) return links
    return this.pr ? [{ number: this.pr.number, url: this.pr.url }] : []
  })

  get prLink(): IssueSidebarPrLink | null {
    return this.prLinks[0] ?? null
  }

  get isDetailWatched(): boolean {
    return this.#watchCount > 0
  }

  canWrite(field: IssueField): boolean {
    return this.writableFields.includes(field)
  }

  get canDelete(): boolean {
    return this.#known && this.kind === 'draft'
  }

  #hostOrder(): string[] {
    const order = serverConnections.serverIds()
    return this.#serverId ? [this.#serverId, ...order.filter((serverId) => serverId !== this.#serverId)] : order
  }

  get #api(): HostApi {
    const serverId = this.#serverId ?? serverConnections.defaultServerId()
    if (!serverId) throw new Error('Primary Solus connection has not been registered')
    return serverConnections.apiFor(serverId)
  }


  async ownerHost(): Promise<string | undefined> {
    if (this.#serverId) return this.#serverId
    await this.#store.ensureLoaded()
    if (this.#serverId) return this.#serverId
    for (const serverId of this.#store.taskReadHosts()) {
      try {
        const details = await serverConnections.apiFor(serverId).issuesGet(this.id)
        if (details?.task) {
          this.hydrate(details.task, serverId)
          return serverId
        }
      } catch {
      }
    }
    return undefined
  }

  watchDetails(): () => void {
    this.#watchCount++
    return () => {
      if (this.#watchCount > 0) this.#watchCount--
    }
  }

  loadDetails(options: { cached?: boolean } = {}): Promise<IssueDetails> {
    if (this.#detailLoad) return this.#detailLoad
    const load = (async () => {
      const serverId = await this.ownerHost()
      if (!serverId) throw new Error('No connected host has this task.')
      const [details, others] = await Promise.all([
        this.data.loadDetails(options),
        this.#readOtherAttachments(serverId),
      ])
      if (this.serverId !== serverId) throw new Error('The task host changed during the read.')
      if (this.data.current.details.value !== details) {
        const current = this.data.current.details.value
        if (current) return current
        throw new Error('The task changed during the read.')
      }
      this.#attachmentHosts.clear()
      for (const { serverId: otherServerId, attachments } of others) {
        for (const link of attachments.links) {
          const key = attachmentKey(link)
          if (details.links.some((held) => attachmentKey(held) === key)) continue
          details.links.push(link)
          this.#attachmentHosts.set(key, otherServerId)
        }
        const activityIds = new Set(details.activity.map((activity) => activity.id))
        for (const activity of attachments.activity) {
          if (!activityIds.has(activity.id)) details.activity.push(activity)
        }
      }
      if (others.length) details.activity.sort((a, b) => a.at - b.at)
      this.applyDetails(details)
      return details
    })().finally(() => {
      if (this.#detailLoad === load) this.#detailLoad = null
    })
    this.#detailLoad = load
    return load
  }

  async #readOtherAttachments(readServerId: string): Promise<Array<{ serverId: string; attachments: IssueAttachments }>> {
    const serverIds = [...this.#sessionsByHost.keys()].filter((serverId) => serverId !== readServerId)
    const answers = await Promise.all(serverIds.map(async (serverId) => {
      try {
        return { serverId, attachments: await serverConnections.apiFor(serverId).issuesAttachments(this.id) }
      } catch {
        return null
      }
    }))
    return answers.filter((answer) => answer !== null)
  }


  async move(target: IssueMoveTarget): Promise<this> {
    const previousCategory = this.category
    const placement = 'sourceKey' in target
      ? this.placements.find((held) => held.sourceKey === target.sourceKey)
      : undefined
    const previousColumnId = placement?.columnId
    if ('category' in target) this.category = target.category
    else if ('columnId' in target && placement) placement.columnId = target.columnId
    try {
      this.hydrate(await this.#api.issuesMove(this.id, target))
    } catch (error) {
      this.category = previousCategory
      if (placement && previousColumnId !== undefined) placement.columnId = previousColumnId
      throw error
    }
    return this
  }

  async update(patch: IssueUpdatePatch): Promise<this> {
    this.hydrate(await this.#api.issuesUpdate(this.id, patch))
    return this
  }

  async markRead(read: boolean): Promise<this> {
    this.hydrate(await this.#api.issuesMarkRead(this.id, read))
    return this
  }


  async delete(): Promise<void> {
    await this.#api.issuesDelete(this.id)
  }

  async comment(input: IssueCommentInput): Promise<this> {
    const serverId = this.#serverId
    const details = await this.#api.issuesComment(this.id, input)
    if (this.#serverId === serverId) this.applyDetails(details)
    return this
  }

  async retryComment(commentId: string): Promise<void> {
    this.applyDetails(await this.#api.issuesRetryComment(this.id, commentId))
  }

  async discardComment(commentId: string): Promise<void> {
    this.applyDetails(await this.#api.issuesDeleteComment(this.id, commentId))
  }

  async dispatchSnapshot(serverId: string): Promise<IssueSnapshot | null> {
    return serverConnections.apiFor(serverId).issuesSnapshot(this.id)
  }

  async linkSession(
    sessionId: string,
    execution: SessionExecutionHost | null,
    serverId?: string,
  ): Promise<void> {
    const api = serverId ? serverConnections.apiFor(serverId) : this.#api
    await api.issuesLinkSession(this.id, sessionId, 'working', execution)
  }

  async link(input: IssueLinkInput): Promise<void> {
    this.#applyAttachments(this.#serverId, await this.#api.issuesLink(this.id, input))
    this.#store.noteLinked(
      { kind: input.kind, targetScope: input.targetScope ?? '', targetKey: input.targetKey },
      this,
    )
  }

  async unlink(kind: IssueLinkKind, targetKey: string, targetScope = ''): Promise<void> {
    const heldBy = this.#attachmentHosts.get(attachmentKey({ kind, targetScope, targetKey }))
    const api = heldBy ? serverConnections.apiFor(heldBy) : this.#api
    this.#applyAttachments(heldBy ?? this.#serverId, await api.issuesUnlink(this.id, kind, targetKey, targetScope))
    this.#store.noteUnlinked({ kind, targetScope, targetKey }, this.id)
  }

  async attachArtifact(workId: string): Promise<void> {
    this.applyDetails(await this.#api.issuesAttachArtifact(this.id, workId))
  }

  #applyAttachments(serverId: string | null, attachments: IssueAttachments): void {
    const details = this.#details
    if (!details) return
    const fromOtherHosts = details.links.filter((link) => {
      const heldBy = this.#attachmentHosts.get(attachmentKey(link)) ?? this.#serverId
      return heldBy !== serverId
    })
    for (const key of this.#attachmentHosts.keys()) {
      if (this.#attachmentHosts.get(key) === serverId) this.#attachmentHosts.delete(key)
    }
    if (serverId && serverId !== this.#serverId) {
      for (const link of attachments.links) this.#attachmentHosts.set(attachmentKey(link), serverId)
    }
    details.links = [...attachments.links, ...fromOtherHosts]
    if (serverId === this.#serverId) {
      details.activity = attachments.activity
      this.#applyDetailPrLinks(details)
    }
  }


  trackSessionStart(sessionId: string, serverId?: string): void {
    this.bindSession(sessionId)
    if (this.sessions.some((link) => link.sessionId === sessionId)) return
    const heldBy = serverId ?? this.#serverId ?? serverConnections.defaultServerId()
    if (!heldBy) return
    this.#sessionsByHost.set(heldBy, [...(this.#sessionsByHost.get(heldBy) ?? []), {
      issueId: this.id,
      sessionId,
      sessionTitle: null,
      provider: null,
      model: null,
      startedAt: Date.now(),
      lastActivityAt: null,
      linkedAt: Date.now(),
    }])
  }

  applySessionLink(serverId: string, link: IssueSessionLink): void {
    const held = this.#sessionsByHost.get(serverId) ?? []
    const index = held.findIndex((existing) => existing.sessionId === link.sessionId)
    this.#sessionsByHost.set(serverId, index === -1 ? [...held, link] : held.with(index, link))
    this.bindSession(link.sessionId)
  }

  bindSession(sessionId: string): void {
    const held = this.#store.taskIdsBySessionId.get(sessionId) ?? []
    if (!held.includes(this.id)) this.#store.taskIdsBySessionId.set(sessionId, [...held, this.id])
  }

  unbindSession(sessionId: string): void {
    const held = this.#store.taskIdsBySessionId.get(sessionId)
    if (!held?.includes(this.id)) return
    const kept = held.filter((taskId) => taskId !== this.id)
    if (kept.length) this.#store.taskIdsBySessionId.set(sessionId, kept)
    else this.#store.taskIdsBySessionId.delete(sessionId)
  }

  async unlinkSession(sessionId: string): Promise<void> {
    const heldBy = hostOfSessionLink(this.#sessionsByHost, this.#hostOrder(), sessionId)
    const api = heldBy ? serverConnections.apiFor(heldBy) : this.#api
    await api.issuesUnlinkSession(this.id, sessionId)
    for (const [serverId, held] of this.#sessionsByHost) {
      if (!held.some((link) => link.sessionId === sessionId)) continue
      const kept = held.filter((link) => link.sessionId !== sessionId)
      if (kept.length) this.#sessionsByHost.set(serverId, kept)
      else this.#sessionsByHost.delete(serverId)
    }
    this.unbindSession(sessionId)
  }

  applyHostAttachments(serverId: string, sessions: IssueSessionLink[], prLinks: IssueSidebarPrLink[]): void {
    for (const link of this.#sessionsByHost.get(serverId) ?? []) this.unbindSession(link.sessionId)
    if (sessions.length) this.#sessionsByHost.set(serverId, sessions)
    else this.#sessionsByHost.delete(serverId)
    const heldPrLinks = this.#prLinksByHost.get(serverId)
    if (!prLinks.length) {
      if (heldPrLinks) this.#prLinksByHost.delete(serverId)
    } else if (!samePrLinks(heldPrLinks, prLinks)) {
      this.#prLinksByHost.set(serverId, prLinks)
    }
    for (const link of this.sessions) this.bindSession(link.sessionId)
  }

  hideForUndo(): void {
    this.#hiddenForUndo = true
  }

  restore(): void {
    this.#hiddenForUndo = false
  }


  hydrate(record: TaskRecord | IssueSummary, serverId?: string): this {
    if (serverId) this.serverId = serverId
    if (this.#hiddenForUndo) return this
    if (!this.#known) {
      this.#known = true
      this.#store.noteTaskKnown()
    }
    this.providerId = record.providerId
    this.kind = record.kind
    this.reference = record.reference
    this.title = record.title
    if ('body' in record) {
      this.body = record.body
      this.#hasBody = true
      if (!sameEpic(this.epic, record.epic)) this.epic = record.epic
    }
    this.url = record.url
    this.category = record.category
    if (JSON.stringify(this.assignees) !== JSON.stringify(record.assignees ?? [])) this.assignees = record.assignees ?? []
    this.assignee = record.assignee
    this.assigneeAvatarUrl = record.assigneeAvatarUrl
    if (this.author?.login !== record.author?.login || this.author?.avatarUrl !== record.author?.avatarUrl) this.author = record.author
    this.commentCount = record.commentCount
    this.dueDate = record.dueDate
    this.priority = record.priority
    this.createdAt = record.createdAt
    this.updatedAt = record.updatedAt
    this.lastReadAt = record.lastReadAt
    if (this.state.id !== record.state.id || this.state.name !== record.state.name || this.state.category !== record.state.category) {
      this.state = record.state
    }
    if (!samePlacements(this.placements, record.placements)) this.placements = record.placements
    if (!sameStrings(this.labels, record.labels)) this.labels = record.labels
    if (!sameStrings(this.writableFields, record.writableFields)) this.writableFields = record.writableFields
    if (!samePr(this.pr, record.pr)) this.pr = record.pr
    return this
  }

  applyDetails(details: IssueDetails): void {
    this.data.adopt(details)
    this.hydrate(details.task)
    this.#details = details
    this.#applyDetailPrLinks(details)
  }

  #applyDetailPrLinks(details: IssueDetails): void {
    const serverId = this.#serverId
    if (!serverId) return
    const held = this.#prLinksByHost.get(serverId) ?? []
    const links = prLinksOf(details, this.#attachmentHosts).map((link) => ({
      ...link,
      snapshot: held.find((current) => current.number === link.number
        && current.targetScope === link.targetScope)?.snapshot,
    }))
    if (!links.length) {
      if (held.length) this.#prLinksByHost.delete(serverId)
    } else if (!samePrLinks(held, links)) {
      this.#prLinksByHost.set(serverId, links)
    }
  }
}

function attachmentKey(link: Pick<IssueLink, 'kind' | 'targetScope' | 'targetKey'>): string {
  return `${link.kind}:${link.targetScope}:${link.targetKey}`
}

function prLinksOf(details: IssueDetails, attachmentHosts: ReadonlyMap<string, string>): IssueSidebarPrLink[] {
  return details.links
    .filter((link) => link.kind === 'pr'
      && Number.isSafeInteger(Number(link.targetKey))
      && !attachmentHosts.has(attachmentKey(link)))
    .map((pr) => {
      const prLink: IssueSidebarPrLink = {
        number: Number(pr.targetKey),
        title: pr.liveTitle || pr.title,
        targetScope: pr.targetScope,
        createdBy: pr.createdBy,
      }
      if (pr.url) prLink.url = pr.url
      if (pr.originSessionId) prLink.originSessionId = pr.originSessionId
      if (pr.ownerSessionId) prLink.ownerSessionId = pr.ownerSessionId
      return prLink
    })
}
