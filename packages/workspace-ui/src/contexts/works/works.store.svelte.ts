import { WorkHistoryStore } from './work-history.store.svelte'
import { WorkReviewsStore } from './work-reviews.store.svelte'
import { WorkLiveStore } from './work-live.store.svelte'
import type { AgentId, PlanComment, PlanCommentReply, Work, WorkAnnotations, WorkExportResult, WorkListingMeta, WorkType } from '@solus/contracts/types'
import type { NewWorkComment, WorkCommentCommand } from '@solus/contracts/comment-commands'
import type { PrArtifactPublished } from '@solus/contracts/pr-artifacts'
import type { PrRef } from '@solus/contracts/providers'
import { uuid } from '@solus/contracts/uuid'
import { workPreview } from '@solus/contracts/work-preview'
import { serverConnections } from '@solus/client-core/server-connections'
import type { HostApi } from '@solus/client-core/host-api'
import { rpcErrorCode } from '@solus/client-core/rpc-error'
import { ApiRequestError } from '@solus/client-core/sdk/solus-api'
import { hosts } from '../hosts/hosts.svelte'
import { organizationSelection } from '../connections/organization-selection.store.svelte'
import { LOCAL_ORGANIZATION_ID, recordVisibleInWindow } from '../../lib/organization-filter'
import { createSubscriber, SvelteMap, SvelteSet } from 'svelte/reactivity'
import { firstHeadingTitle, isPlaceholderWorkTitle } from './work-title'
import { reconcileComments } from './comment-sync'
import { OpenWork, unavailableReasonOf, type OpenWorkHost } from './open-work.svelte'

export type WorkListing = WorkListingMeta

export interface OpenWorkLease {
  readonly work: OpenWork
  release(): void
}

export class WorksStore {
  readonly history = new WorkHistoryStore((workId, read, likelyServerId) => this.followMove(workId, read, likelyServerId))
  readonly live = new WorkLiveStore({ title: (workId) => this.get(workId)?.title || 'Untitled' })
  readonly reviews = new WorkReviewsStore(workId => this.apiForWork(workId), serverId => serverConnections.apiFor(serverId), workId => this.hostFor(workId))
  works = $state<Record<string, WorkListing>>({})
  saved = $state<Record<string, Work>>({})
  readonly pendingWorkDeletes = new SvelteSet<string>()
  annotations = $state<Record<string, WorkAnnotations>>({})
  pendingThread = $state<{ workId: string; threadId: string } | null>(null)
  streaming = $state<Record<string, boolean>>({})
  private hostByWorkId = new SvelteMap<string, string>()
  private savedFrom = new Map<string, string>()
  listLoading = $state(false)
  private annotationLoadTokens = new Map<string, number>()
  private nextLoadToken = 0
  private listLoad: Promise<void> | null = null
  private hasListed = false
  listAnswered = $state(false)
  private savedReads = new Map<string, Promise<Work | null>>()
  private openWorks = new Map<string, OpenWork>()

  addProvisional(agentProvider: AgentId, cwd: string, serverId?: string): string {
    const tempId = uuid()
    const now = new Date().toISOString()
    this.works[tempId] = {
      id: tempId,
      organizationId: LOCAL_ORGANIZATION_ID,
      title: '',
      preview: '',
      type: 'doc',
      createdAt: now,
      updatedAt: now,
      sessionIds: [],
      agentProvider,
      cwd,
    }
    this.streaming[tempId] = true
    if (serverId) this.hostByWorkId.set(tempId, serverId)
    return tempId
  }

  finalizeProvisional(tempId: string | null, realId: string, title: string, docType: WorkType, content: string, serverId?: string): void {
    const provisional = tempId ? this.works[tempId] : undefined
    const ownerServerId = serverId ?? (tempId ? this.hostByWorkId.get(tempId) : undefined)
    const now = new Date().toISOString()
    const listing: WorkListing = provisional ?? {
      id: realId,
      organizationId: LOCAL_ORGANIZATION_ID,
      title,
      preview: '',
      type: docType,
      createdAt: now,
      updatedAt: now,
      sessionIds: [],
      agentProvider: 'claude-code',
      cwd: '~',
    }
    if (tempId && tempId !== realId) {
      delete this.works[tempId]
      this.hostByWorkId.delete(tempId)
    }
    if (tempId) delete this.streaming[tempId]
    listing.id = realId
    listing.title = title
    listing.type = docType
    listing.preview = workPreview(docType, content)
    listing.updatedAt = now
    this.works[realId] = listing
    if (ownerServerId && !this.hostByWorkId.has(realId)) this.hostByWorkId.set(realId, ownerServerId)
  }

  removeProvisional(tempId: string): void {
    delete this.works[tempId]
    delete this.streaming[tempId]
    this.hostByWorkId.delete(tempId)
  }

  rememberHost(workId: string, serverId: string): void {
    this.hostByWorkId.set(workId, serverId)
  }

  private async followMove<T>(workId: string, read: (api: HostApi) => Promise<T>, likelyServerId?: string): Promise<T> {
    const guessedServerId = this.hostByWorkId.has(workId) ? undefined : likelyServerId
    if (!this.hostByWorkId.has(workId) && !guessedServerId) await this.loadAll()
    const askedServerId = this.hostByWorkId.get(workId) ?? guessedServerId ?? serverConnections.defaultServerId()
    try {
      return await read(guessedServerId ? serverConnections.apiFor(guessedServerId) : this.apiForWork(workId))
    } catch (error) {
      if (!isMovedError(error) && !(guessedServerId && isMissingWorkError(error))) throw error
      await this.loadAll()
      const ownerServerId = this.hostByWorkId.get(workId)
      if (!ownerServerId || ownerServerId === askedServerId) throw error
      return read(serverConnections.apiFor(ownerServerId))
    }
  }

  hostFor(workId: string): string | null {
    return this.hostByWorkId.get(workId) ?? null
  }

  get visibleWorks(): WorkListing[] {
    const activeOrganizationId = organizationSelection.activeOrganizationId
    return Object.values(this.works).filter((work) => !this.pendingWorkDeletes.has(work.id) && recordVisibleInWindow(work.organizationId, activeOrganizationId, this.hostByWorkId.get(work.id)))
  }

  markPublished(workId: string, organizationId: string, cloudServerId: string): void {
    const previousServerId = this.hostByWorkId.get(workId)
    this.hostByWorkId.set(workId, cloudServerId)
    this.clearCachedSidecars(workId)
    const listing = this.works[workId]
    if (listing) listing.organizationId = organizationId
    const held = this.saved[workId]
    if (held) held.organizationId = organizationId
    const open = this.openWorks.get(workId)
    if (open && previousServerId !== cloudServerId) open.bind(this.openWorkHost(cloudServerId))
  }

  acceptCreated(work: Work, serverId: string): void {
    this.hostByWorkId.set(work.id, serverId)
    this.acceptSaved(work, serverId)
  }

  acceptSaved(work: Work, serverId: string): void {
    const owner = this.hostByWorkId.get(work.id)
    if (owner && owner !== serverId) return
    if (!owner) this.hostByWorkId.set(work.id, serverId)
    const held = this.saved[work.id]
    if (held && this.savedFrom.get(work.id) === serverId && !isNewerRecord(work, held)) return
    if (held) applyRecord(held, work)
    else this.saved[work.id] = work
    this.savedFrom.set(work.id, serverId)
    const listing = this.works[work.id]
    if (listing) applyMeta(listing, work)
    else this.works[work.id] = listingOf(work)
    this.openWorks.get(work.id)?.notify(this.saved[work.id], serverId)
  }

  savedWork(workId: string): Work | undefined {
    return this.saved[workId]
  }

  savedWorkToShow(workId: string): Work | undefined {
    if (!this.streaming[workId]) this.savedWorkSubscriber(workId)()
    return this.saved[workId]
  }

  private readonly savedWorkSubscribers = new Map<string, () => void>()
  private savedWorkSubscriber(workId: string): () => void {
    let subscribe = this.savedWorkSubscribers.get(workId)
    if (!subscribe) {
      subscribe = createSubscriber(() => { void this.ensureContent(workId, 'conversation-view') })
      this.savedWorkSubscribers.set(workId, subscribe)
    }
    return subscribe
  }

  openWork(workId: string, serverIdHint?: string): OpenWorkLease {
    if (serverIdHint && !this.hostByWorkId.has(workId)) this.hostByWorkId.set(workId, serverIdHint)
    let open = this.openWorks.get(workId)
    if (!open) {
      open = new OpenWork(workId, {
        saved: (id, serverId) => (this.savedFrom.get(id) === serverId ? this.saved[id] : undefined),
        accept: (work, serverId) => this.acceptSaved(work, serverId),
      })
      this.openWorks.set(workId, open)
      const serverId = this.hostByWorkId.get(workId) ?? serverConnections.defaultServerId()
      if (!serverId) {
        open.status = 'error'
        open.error = 'No Solus host is connected.'
      } else if (!this.streaming[workId]) {
        open.bind(this.openWorkHost(serverId))
      }
    }
    const held = open
    held.refs++
    let released = false
    return {
      work: held,
      release: () => {
        if (released) return
        released = true
        held.refs--
        if (held.refs > 0 || this.openWorks.get(workId) !== held) return
        held.stop()
        this.openWorks.delete(workId)
      },
    }
  }

  private openWorkHost(serverId: string): OpenWorkHost {
    const resolved = serverConnections.resolveId(serverId)
    return {
      serverId,
      api: serverConnections.apiFor(serverId),
      subscribe: (type, listener) => serverConnections.eventsFor(serverId).subscribe(type, (payload) => listener(payload)),
      onReadinessChange: (listener) => serverConnections.onReadinessChange((changedServerId, readiness) => {
        if (changedServerId === resolved) listener(readiness)
      }),
      readiness: () => serverConnections.readinessFor(serverId).readiness,
    }
  }

  private apiForWork(workId: string): HostApi {
    const serverId = this.hostByWorkId.get(workId) ?? serverConnections.defaultServerId()
    if (!serverId) throw new Error('Primary Solus connection has not been registered')
    return serverConnections.apiFor(serverId)
  }

  annotationComments(workId: string): PlanComment[] {
    return this.annotations[workId]?.comments ?? []
  }

  showThread(workId: string, threadId: string): void {
    this.pendingThread = { workId, threadId }
  }

  takePendingThread(workId: string): string | null {
    const pending = this.pendingThread
    if (pending?.workId !== workId || !this.annotationComments(workId).some((comment) => comment.id === pending.threadId)) return null
    this.pendingThread = null
    return pending.threadId
  }

  async loadAnnotations(workId: string, serverId?: string): Promise<WorkAnnotations | null> {
    if (serverId) this.hostByWorkId.set(workId, serverId)
    const token = ++this.nextLoadToken
    this.annotationLoadTokens.set(workId, token)
    try {
      const ann = await this.apiForWork(workId).loadWorkAnnotations(workId)
      if (this.annotationLoadTokens.get(workId) !== token) return this.annotations[workId] ?? null
      return this.acceptAnnotations(workId, ann)
    } catch (err) {
      logWorkLoad('error', 'annotation load failed', { workId, error: formatError(err) })
      return this.annotations[workId] ?? null
    }
  }

  watchAnnotations(workId: string, onLoaded?: () => void): () => void {
    return serverConnections.eventsForApi(this.apiForWork(workId)).subscribe('annotations.changed', (change) => {
      if (change.kind !== 'work' || change.targetId !== workId) return
      void this.loadAnnotations(workId).then(() => onLoaded?.())
    })
  }

  private async applyComment(workId: string, command: WorkCommentCommand): Promise<void> {
    try {
      this.acceptAnnotations(workId, await this.apiForWork(workId).applyWorkComment(workId, command))
    } catch (err) {
      logWorkLoad('error', 'comment command failed', { workId, kind: command.kind, error: formatError(err) })
      await this.loadAnnotations(workId)
    }
  }

  private acceptAnnotations(workId: string, ann: WorkAnnotations | null): WorkAnnotations {
    const entry = this.ensureAnnotationsEntry(workId)
    entry.updatedAt = ann?.updatedAt ?? Date.now()
    reconcileComments(entry.comments, ann?.comments ?? [])
    return entry
  }

  async addAnnotationComment(workId: string, comment: PlanComment): Promise<void> {
    const entry = this.ensureAnnotationsEntry(workId)
    entry.comments.push({ createdAt: Date.now(), ...comment })
    entry.updatedAt = Date.now()
    await this.applyComment(workId, { kind: 'add', comment: newWorkComment(comment) })
  }

  async editAnnotationComment(workId: string, commentId: string, text: string): Promise<void> {
    const comment = this.annotations[workId]?.comments.find((x) => x.id === commentId)
    if (!comment) return
    comment.comment = text
    await this.applyComment(workId, { kind: 'edit', commentId, text })
  }

  async deleteAnnotationComment(workId: string, commentId: string): Promise<void> {
    const comments = this.annotations[workId]?.comments
    if (!comments) return
    const index = comments.findIndex((x) => x.id === commentId)
    if (index === -1) return
    comments.splice(index, 1)
    await this.applyComment(workId, { kind: 'delete', commentId })
  }

  async addAnnotationReply(workId: string, commentId: string, reply: PlanCommentReply): Promise<void> {
    const comment = this.annotations[workId]?.comments.find((x) => x.id === commentId)
    if (!comment) return
    if (comment.replies) comment.replies.push(reply)
    else comment.replies = [reply]
    await this.applyComment(workId, { kind: 'reply', commentId, reply: { id: reply.id, text: reply.text } })
  }

  async setAnnotationResolved(workId: string, commentId: string, resolved: boolean): Promise<void> {
    const comment = this.annotations[workId]?.comments.find((x) => x.id === commentId)
    if (!comment) return
    if (resolved) {
      comment.resolvedAt = Date.now()
    } else {
      delete comment.resolvedAt
      delete comment.resolvedBy
    }
    await this.applyComment(workId, { kind: 'resolve', commentId, resolved })
  }

  async resolveOpenAnnotationComments(workId: string): Promise<void> {
    const now = Date.now()
    for (const comment of this.annotationComments(workId)) {
      if (comment.resolvedAt !== undefined) continue
      comment.resolvedAt = now
    }
    await this.applyComment(workId, { kind: 'resolve-open' })
  }

  async markAnnotationRead(workId: string, commentId: string): Promise<void> {
    const comment = this.annotations[workId]?.comments.find((x) => x.id === commentId)
    if (!comment) return
    comment.readAt = Date.now()
    try {
      this.acceptAnnotations(workId, await this.apiForWork(workId).markWorkCommentRead(workId, commentId))
    } catch (err) {
      logWorkLoad('error', 'comment read mark failed', { workId, error: formatError(err) })
    }
  }

  async save(workId: string, updates: Partial<Pick<Work, 'title' | 'preview' | 'content'>>, base: Pick<Work, 'updatedAt' | 'contentVersion'>): Promise<Work> {
    const write = this.withDerivedTitle(this.works[workId], updates)
    const serverId = this.hostByWorkId.get(workId) ?? serverConnections.defaultServerId()
    if (!serverId) throw new Error('Primary Solus connection has not been registered')
    try {
      const updated = await serverConnections.apiFor(serverId).saveWork(workId, write, base)
      this.acceptSaved(updated, serverId)
      return updated
    } catch (error) {
      const reason = isMissingWorkError(error) ? 'deleted' : unavailableReasonOf(error)
      if (reason) this.openWorks.get(workId)?.markUnavailable(reason)
      throw error
    }
  }

  private withDerivedTitle(
    work: WorkListing | undefined,
    updates: Partial<Pick<Work, 'title' | 'preview' | 'content'>>,
  ): Partial<Pick<Work, 'title' | 'preview' | 'content'>> {
    if (updates.title !== undefined || updates.content === undefined) return updates
    if (!work || !isPlaceholderWorkTitle(work.title)) return updates
    const heading = firstHeadingTitle(updates.content)
    return heading ? { ...updates, title: heading } : updates
  }

  applyRemoteUpdate(workId: string, title: string, content: string, updatedAt: string, serverId?: string): void {
    if (serverId && !this.hostByWorkId.has(workId)) this.hostByWorkId.set(workId, serverId)
    const listing = this.works[workId]
    if (!listing) {
      void this.readSaved(workId, 'agent-update')
      return
    }
    if (Date.parse(updatedAt) < Date.parse(listing.updatedAt)) return
    if (title) listing.title = title
    listing.preview = workPreview(listing.type, content)
    listing.updatedAt = updatedAt
    const held = this.saved[workId]
    if (!held || this.openWorks.has(workId) || Date.parse(updatedAt) <= Date.parse(held.updatedAt)) return
    void this.readSaved(workId, 'agent-update')
  }

  ensureListed(): void {
    if (this.hasListed) return
    this.hasListed = true
    void this.loadAll()
  }

  loadAll(): Promise<void> {
    if (this.listLoad) return this.listLoad
    const load = (async () => {
      try {
        const serverIds = serverConnections.serverIds().filter(
          (serverId) => serverConnections.readinessFor(serverId).readiness === 'ready' && hosts.hasCollaboration(serverId),
        )
        await Promise.all(serverIds.map(async (serverId) => {
          let metas: WorkListing[]
          try {
            metas = await serverConnections.apiFor(serverId).listWorks()
          } catch (error) {
            logWorkLoad('error', 'work list host load failed', { serverId, error: formatError(error) })
            return
          }
          void this.reviews.loadHost(serverId)
          const liveIds = new Set<string>()
          for (const meta of metas) {
            liveIds.add(meta.id)
            this.hostByWorkId.set(meta.id, serverId)
            const listing = this.works[meta.id]
            if (!listing) this.works[meta.id] = listingOf(meta)
            else if (Date.parse(meta.updatedAt) >= Date.parse(listing.updatedAt)) applyMeta(listing, meta)
            const held = this.saved[meta.id]
            if (held && Date.parse(meta.updatedAt) > Date.parse(held.updatedAt)) this.refreshSaved(meta.id)
          }
          for (const id of Object.keys(this.works)) {
            if (this.hostByWorkId.get(id) !== serverId || liveIds.has(id) || this.streaming[id]) continue
            const open = this.openWorks.get(id)
            if (open) {
              void open.refresh()
              continue
            }
            this.forget(id)
          }
        }))
      } catch (err) {
        logWorkLoad('error', 'work list load failed', { error: formatError(err) })
      } finally {
        this.listLoad = null
        this.listLoading = false
        this.listAnswered = true
      }
    })()
    this.listLoad = load
    this.listLoading = true
    return load
  }

  ensureContent(workId: string, source = 'unknown', likelyServerId?: string): Promise<Work | null> {
    const held = this.saved[workId]
    if (held) return Promise.resolve(held)
    if (this.streaming[workId]) return Promise.resolve(null)
    return this.readSaved(workId, source, likelyServerId)
  }

  private refreshSaved(workId: string): void {
    const open = this.openWorks.get(workId)
    if (open) void open.refresh()
    else void this.readSaved(workId, 'stale-listing')
  }

  private readSaved(workId: string, source: string, likelyServerId?: string): Promise<Work | null> {
    const pending = this.savedReads.get(workId)
    if (pending) return pending
    const read = this.loadSavedFromHost(workId, source, likelyServerId).finally(() => this.savedReads.delete(workId))
    this.savedReads.set(workId, read)
    return read
  }

  private async loadSavedFromHost(workId: string, source: string, likelyServerId?: string): Promise<Work | null> {
    if (!(this.hostByWorkId.get(workId) ?? likelyServerId ?? serverConnections.defaultServerId())) return null
    try {
      const work = await this.followMove(workId, (api) => api.loadWork(workId), likelyServerId)
      const serverId = this.hostByWorkId.get(workId) ?? likelyServerId ?? serverConnections.defaultServerId()
      if (work && serverId) {
        this.acceptSaved(work, serverId)
        return this.saved[workId] ?? null
      }
      logWorkLoad('warn', 'host read returned no work', { workId, source, hadListing: !!this.works[workId] })
    } catch (err) {
      logWorkLoad('error', 'host read failed', { workId, source, hadListing: !!this.works[workId], error: formatError(err) })
    }
    return null
  }

  async remove(workId: string): Promise<void> {
    try {
      await this.apiForWork(workId).deleteWork(workId)
    } catch (err) {
      if (!isMissingWorkError(err)) throw err
    } finally {
      await this.loadAll()
      this.openWorks.get(workId)?.markUnavailable('deleted')
      this.forget(workId)
    }
  }

  beginWorkDelete(workId: string): void {
    this.pendingWorkDeletes.add(workId)
  }

  commitWorkDelete(workId: string): void {
    void this.remove(workId).finally(() => this.pendingWorkDeletes.delete(workId))
  }

  undoWorkDelete(workId: string): void {
    this.pendingWorkDeletes.delete(workId)
  }

  async duplicate(workId: string): Promise<Work> {
    const api = this.apiForWork(workId)
    const ownerServerId = this.hostByWorkId.get(workId) ?? serverConnections.defaultServerId()
    const duplicated = await api.duplicateWork(workId)
    if (ownerServerId) this.acceptCreated(duplicated, ownerServerId)
    return duplicated
  }

  async setPinned(workId: string, pinned: boolean): Promise<void> {
    const listing = this.works[workId]
    if (listing) listing.pinned = pinned
    await this.apiForWork(workId).setWorkPinned(workId, pinned)
  }

  exportToPath(workId: string, path: string): Promise<WorkExportResult> {
    return this.apiForWork(workId).worksExport({ workId, path })
  }

  publishToPullRequest(workId: string, pr: PrRef, name: string): Promise<PrArtifactPublished> {
    return this.apiForWork(workId).prPublishWorkArtifact(pr, { workId, name })
  }

  linkSession(workId: string, sessionId: string): void {
    this.linkSessionLocal(workId, sessionId)
    void this.apiForWork(workId).linkWorkSession(workId, sessionId)
  }

  async restoreRevision(workId: string, revisionId: number, expectedContentVersion: number): Promise<Work> {
    const serverId = this.hostByWorkId.get(workId) ?? serverConnections.defaultServerId()
    if (!serverId) throw new Error('Primary Solus connection has not been registered')
    const restored = await serverConnections.apiFor(serverId).restoreWorkRevision(workId, revisionId, expectedContentVersion)
    this.acceptSaved(restored, serverId)
    void this.history.load(workId)
    return restored
  }

  linkSessionLocal(workId: string, sessionId: string): void {
    const work = this.works[workId]
    if (!work) return
    const sessionIds = work.sessionIds ?? (work.sessionId ? [work.sessionId] : [])
    if (!sessionIds.includes(sessionId)) sessionIds.push(sessionId)
    work.sessionIds = sessionIds
    if (!work.sessionId) work.sessionId = sessionId
  }

  get(workId: string): WorkListing | undefined {
    return this.works[workId]
  }

  private forget(workId: string): void {
    delete this.works[workId]
    delete this.saved[workId]
    delete this.streaming[workId]
    this.savedFrom.delete(workId)
    this.hostByWorkId.delete(workId)
    this.clearCachedSidecars(workId)
    this.reviews.forget(workId)
  }
  private ensureAnnotationsEntry(workId: string): WorkAnnotations {
    let entry = this.annotations[workId]
    if (!entry) {
      entry = { version: 1, workId, comments: [], updatedAt: 0 }
      this.annotations[workId] = entry
    }
    return entry
  }

  private clearCachedSidecars(workId: string): void {
    delete this.annotations[workId]
    this.annotationLoadTokens.delete(workId)
    this.history.forget(workId)
  }
}

function isNewerRecord(next: Work, held: Work): boolean {
  if (next.contentVersion !== held.contentVersion) return next.contentVersion > held.contentVersion
  return Date.parse(next.updatedAt) > Date.parse(held.updatedAt)
}

function listingOf(work: WorkListing): WorkListing {
  const listing: WorkListing = {
    id: work.id,
    organizationId: work.organizationId,
    title: work.title,
    preview: work.preview,
    type: work.type,
    createdAt: work.createdAt,
    updatedAt: work.updatedAt,
    agentProvider: work.agentProvider,
    cwd: work.cwd,
  }
  applyMeta(listing, work)
  return listing
}

function applyMeta(work: WorkListing, meta: WorkListing): void {
  work.id = meta.id
  work.organizationId = meta.organizationId
  work.title = meta.title
  work.preview = meta.preview
  work.type = meta.type
  work.createdAt = meta.createdAt
  work.updatedAt = meta.updatedAt
  work.sessionId = meta.sessionId
  work.sessionIds = meta.sessionIds
  work.agentProvider = meta.agentProvider
  work.cwd = meta.cwd
  work.pinned = meta.pinned
  work.role = meta.role
  work.ownerKey = meta.ownerKey
  work.share = meta.share
}

function applyRecord(work: Work, next: Work): void {
  applyMeta(work, next)
  work.content = next.content
  work.contentVersion = next.contentVersion
  work.contentHash = next.contentHash
  work.contentAuthor = next.contentAuthor
}

function isMovedError(error: Parameters<typeof String>[0]): boolean {
  if (error instanceof ApiRequestError) return error.code === 'moved'
  return error instanceof Error && rpcErrorCode(error) === 'MOVED'
}

function isMissingWorkError(err: Parameters<typeof String>[0]): boolean {
  return err instanceof Error && err.message.includes('Work not found:')
}

function logWorkLoad<Data extends object>(
  level: 'debug' | 'info' | 'warn' | 'error',
  message: string,
  data: Data,
): void {
  console[level](`[Solus][WorksStore] ${message}`, data)
}

function newWorkComment(comment: PlanComment): NewWorkComment {
  const next: NewWorkComment = { id: comment.id, selectedText: comment.selectedText, comment: comment.comment }
  if (comment.textOffset !== undefined) next.textOffset = comment.textOffset
  if (comment.pin) next.pin = comment.pin
  return next
}

function formatError(err: Parameters<typeof String>[0]): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`
  return String(err)
}
