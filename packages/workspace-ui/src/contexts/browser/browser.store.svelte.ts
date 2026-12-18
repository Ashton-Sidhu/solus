import { checkoutStore } from '../git/checkout.store.svelte'
import { loginOrigin } from '@solus/contracts/browser-passwords'
import { browserPageForCheckout } from '@solus/contracts/browser-checkout'
import { SvelteMap } from 'svelte/reactivity'
import { browserControlAction, browserWatchNotice, largestFrameCaps, resolveViewport } from '@solus/contracts/browser-types'
import type {
  BrowserAnnotateOp,
  BrowserAnnotationState,
  BrowserAnnotationTool,
  BrowserAppearance,
  BrowserCaptureRequest,
  BrowserCloseResult,
  BrowserCookieImportRequest,
  BrowserCookieImportResult,
  BrowserCookieSourceScan,
  BrowserDetachReason,
  BrowserBasicAuthAnswer,
  BrowserDialogAnswer,
  BrowserDownload,
  BrowserEvidence,
  BrowserEvidenceOptions,
  BrowserEvidenceTarget,
  BrowserFrameCaps,
  BrowserFrameHeader,
  BrowserDiscoveredTarget,
  BrowserInteractOp,
  BrowserInteractResult,
  BrowserNavigateOp,
  BrowserOpenRequest,
  BrowserPage,
  BrowserProfileSet,
  BrowserRecordingResult,
  BrowserRecordingStopRequest,
  BrowserSnapshotRef,
  BrowserSurfaceReport,
  BrowserViewport,
  BrowserViewportRequest,
} from '@solus/contracts/browser-types'
import type { BrowserMark } from '@solus/contracts/types'
import type { BrowserFrameListener } from '@solus/client-core/browser-frame-subscriber'
import { hostKey, splitHostKey } from '@solus/client-core/host-key'
import { subscribeAllHosts } from '@solus/client-core/host-events'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../hosts/hosts.svelte'
import { toasts } from '../../lib/toasts'


export interface BrowserPageEntry {
  serverId: string
  page: BrowserPage
}

export interface CachedBrowserFrame {
  header: BrowserFrameHeader
  data: ArrayBuffer
}

interface ActiveFrameSubscription {
  errorListeners: Map<symbol, (error: Error) => void>
  caps: Map<symbol, BrowserFrameCaps>
  sentCaps: BrowserFrameCaps | null
  capsTimer: ReturnType<typeof setTimeout> | null
}

export interface BrowserFrameWatch {
  setCaps(caps: BrowserFrameCaps): void
  stop(): void
}

const FRAME_CAPS_SETTLE_MS = 150

export type BrowserLinkFollower = (opened: BrowserPageEntry, isBackground: boolean) => void

export class BrowserStore {
  pages = new SvelteMap<string, BrowserPageEntry>()
  targetsByServer = new SvelteMap<string, BrowserDiscoveredTarget[]>()
  activeKey = $state<string | null>(null)
  loadingTargets = $state(false)
  private queuedViewports = new Map<string, BrowserViewportRequest>()
  private applyingViewports = new Set<string>()
  private pageLoadVersions = new Map<string, number>()
  private cachedFrames = new Map<string, CachedBrowserFrame>()
  private activeFrameSubscriptions = new Map<string, ActiveFrameSubscription>()
  private requestedViewports = new SvelteMap<string, BrowserViewport>()

  private linkFollowers = new Map<string, BrowserLinkFollower>()

  onSurfaceRequested: ((key: string, sessionId: string | undefined) => void) | null = null

  readonly entries: BrowserPageEntry[] = $derived([...this.pages.values()].map((entry) => this.projectEntry(entry)).sort((a, b) => a.page.createdAt - b.page.createdAt))

  get activeEntry(): BrowserPageEntry | null {
    const entry = this.activeKey ? this.pages.get(this.activeKey) : undefined
    return entry ? this.projectEntry(entry) : null
  }

  private projectEntry(entry: BrowserPageEntry): BrowserPageEntry {
    const target = entry.page.target
    const state = target.kind === 'url' && target.worktreePath ? checkoutStore.get(entry.serverId, target.worktreePath) : undefined
    const page = browserPageForCheckout(entry.page, state)
    return page === entry.page ? entry : { ...entry, page }
  }

  keyOf(serverId: string, browserPageId: string): string {
    return hostKey(serverId, browserPageId)
  }

  targetsFor(serverId: string): BrowserDiscoveredTarget[] {
    return this.targetsByServer.get(serverId) ?? []
  }

  subscribe(): () => void {
    const unsubscribers = [
      subscribeAllHosts('browser.pageChanged', (serverId, { page }) => {
        const isNew = !this.pages.has(hostKey(serverId, page.browserPageId))
        this.adoptPage(serverId, page)
        if (isNew && page.linkSource) {
          const follow = this.linkFollowers.get(hostKey(serverId, page.linkSource.browserPageId))
          follow?.({ serverId, page }, page.linkSource.isBackground)
        }
      }),
      subscribeAllHosts('browser.pageClosed', (serverId, { browserPageId }) => {
        this.forget(hostKey(serverId, browserPageId))
        this.collectEndedRecording(serverId, browserPageId)
      }),
      subscribeAllHosts('browser.surfaceRequested', (serverId, { browserPageId, sessionId }) => {
        this.onSurfaceRequested?.(hostKey(serverId, browserPageId), sessionId)
      }),
      subscribeAllHosts('browser.profilesChanged', (serverId, { profiles }) => {
        this.adopt(serverId, profiles)
      }),
      serverConnections.onReadinessChange((serverId, status) => {
        if (status !== 'ready') return
        void this.loadPages(serverId).catch(() => {})
        this.restoreFrameSubscriptions(serverId)
      }),
    ]
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  }

  followLinks(sourceKey: string, follower: BrowserLinkFollower): () => void {
    this.linkFollowers.set(sourceKey, follower)
    return () => {
      if (this.linkFollowers.get(sourceKey) === follower) this.linkFollowers.delete(sourceKey)
    }
  }

  async loadPages(serverId: string): Promise<void> {
    const version = (this.pageLoadVersions.get(serverId) ?? 0) + 1
    this.pageLoadVersions.set(serverId, version)
    const pages = await serverConnections.apiFor(serverId).browserListPages()
    if (this.pageLoadVersions.get(serverId) !== version) return
    const present = new Set(
      pages.map((page) => hostKey(serverId, page.browserPageId)),
    )
    for (const [key, entry] of this.pages) {
      if (entry.serverId !== serverId || present.has(key)) continue
      this.forget(key)
      this.collectEndedRecording(serverId, entry.page.browserPageId)
    }
    for (const page of pages) this.adoptPage(serverId, page)
    const first = pages.find((page) => !this.watchNotice({ serverId, page })) ?? pages[0]
    if (!this.activeKey && first) this.activeKey = hostKey(serverId, first.browserPageId)
  }

  private adoptPage(serverId: string, page: BrowserPage): void {
    const key = hostKey(serverId, page.browserPageId)
    const previous = this.pages.get(key)?.page
    const generation = page.control?.generation ?? 0
    const lastGeneration = previous?.control?.generation ?? 0
    if (lastGeneration > generation) return
    if (lastGeneration !== generation) this.queuedViewports.delete(key)
    const wasRecording = !!previous?.recording
    this.pages.set(key, { serverId, page })
    if (!previous && page.openerPageId && this.activeKey === hostKey(serverId, page.openerPageId)) {
      this.activeKey = key
    }
    if (wasRecording && !page.recording) this.collectEndedRecording(serverId, page.browserPageId)
    if (previous) {
      const known = new Set(previous.downloads?.map((download) => download.downloadId))
      for (const download of page.downloads ?? []) {
        if (!known.has(download.downloadId)) this.announceDownload(key, download)
      }
    }
  }

  private announceDownload(key: string, download: BrowserDownload): void {
    toasts.success(`Downloaded ${download.fileName}`, {
      description: 'The file is on the host that runs this page.',
      action: { label: 'Save', onAction: () => void this.saveDownload(key, download) },
    })
  }

  async saveDownload(key: string, download: BrowserDownload): Promise<void> {
    const { serverId } = splitHostKey(key)
    try {
      const signed = await serverConnections.apiFor(serverId).assetCreateUrl(undefined, { assetId: download.assetId, name: download.fileName })
      const link = document.createElement('a')
      link.href = new URL(signed.relativeUrl, serverConnections.httpOriginFor(serverId)).toString()
      link.download = download.fileName
      link.click()
    } catch (error) {
      toasts.error("Couldn't save the download", { description: error instanceof Error ? error.message : undefined })
    }
  }

  setZoom(key: string, zoomFactor: number): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserSetZoom(path, zoomFactor)
  }

  answerBasicAuth(key: string, answer: BrowserBasicAuthAnswer): Promise<boolean> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserAnswerBasicAuth(path, answer)
  }

  async answerDialog(key: string, answer: BrowserDialogAnswer): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    await serverConnections.apiFor(serverId).browserAnswerDialog(path, answer)
  }

  async answerFileChooser(key: string, files: readonly File[] | null): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    const api = serverConnections.apiFor(serverId)
    if (!files) {
      await api.browserAnswerFileChooser(path, null)
      return
    }
    const hostPaths: string[] = []
    for (const file of files) {
      const token = await api.browserFileUploadToken(path, { name: file.name, mime: file.type || 'application/octet-stream', size: file.size })
      const response = await fetch(new URL(token.relativeUrl, serverConnections.httpOriginFor(serverId)), { method: 'POST', body: file })
      if (!response.ok) throw new Error((await response.text()).trim() || `The upload failed (${response.status}).`)
      hostPaths.push(token.hostPath)
    }
    await api.browserAnswerFileChooser(path, hostPaths)
  }

  async loadTargets(serverId: string): Promise<void> {
    this.loadingTargets = true
    try {
      this.targetsByServer.set(serverId, await serverConnections.apiFor(serverId).browserListTargets())
    } finally {
      this.loadingTargets = false
    }
  }

  sitePermissions(key: string, change?: import('@solus/contracts/browser-types').SiteChange) {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserSitePermissions(path, change)
  }

  async passwords(key: string, origin: string, action: import('@solus/contracts/browser-passwords').PasswordAction) {
    const { serverId, path } = splitHostKey(key)
    const api = serverConnections.apiFor(serverId)
    const result = await api.browserPasswords({ browserPageId: path, origin, action })
    const page = this.pages.get(key)?.page
    if (!page || loginOrigin(page.url) !== origin) throw new Error('The page changed. Open Passwords again.')
    return result
  }

  async open(serverId: string, request: BrowserOpenRequest): Promise<string> {
    const page = await serverConnections.apiFor(serverId).browserOpen(request)
    const key = hostKey(serverId, page.browserPageId)
    this.pages.set(key, { serverId, page })
    this.activeKey = key
    return key
  }

  private readonly snapshotPages = new Map<string, string>()

  async openSnapshot(serverId: string, snapshot: BrowserSnapshotRef): Promise<string> {
    await this.loadPages(serverId)
    const key = hostKey(serverId, snapshot.browserPageId)
    const currentKey = this.snapshotPages.get(key) ?? key
    if (this.pages.has(currentKey)) {
      this.activeKey = currentKey
      return splitHostKey(currentKey).path
    }
    const openedKey = await this.open(serverId, {
      target: { kind: 'url', url: snapshot.url },
      appearance: snapshot.appearance,
    })
    this.snapshotPages.set(key, openedKey)
    return splitHostKey(openedKey).path
  }

  async close(key: string, options: { force?: boolean } = {}): Promise<BrowserCloseResult> {
    const { serverId, path } = splitHostKey(key)
    const result = await serverConnections.apiFor(serverId).browserClose(path, options.force)
    if (result.closed) this.forget(key)
    return result
  }

  private forget(key: string): void {
    const openerPageId = this.pages.get(key)?.page.openerPageId
    this.pages.delete(key)
    this.queuedViewports.delete(key)
    this.requestedViewports.delete(key)
    this.annotations.delete(key)
    this.cachedFrames.delete(key)
    this.recordingErrors.delete(key)
    if (this.activeKey !== key) return
    const { serverId } = splitHostKey(key)
    const openerKey = openerPageId ? hostKey(serverId, openerPageId) : null
    if (openerKey && this.pages.has(openerKey)) {
      this.activeKey = openerKey
      return
    }
    const next = this.entries[0]
    this.activeKey = next ? hostKey(next.serverId, next.page.browserPageId) : null
  }

  navigate(key: string, op: BrowserNavigateOp): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserNavigate(path, op)
  }

  setViewport(key: string, request: BrowserViewportRequest): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserSetViewport(path, request)
  }

  commitViewport(key: string, request: BrowserViewportRequest, onError: (error: Error) => void): void {
    this.queuedViewports.set(key, request)
    this.requestedViewports.set(key, resolveViewport(request))
    if (this.applyingViewports.has(key)) return
    void this.drainViewports(key, onError)
  }

  private async drainViewports(key: string, onError: (error: Error) => void): Promise<void> {
    this.applyingViewports.add(key)
    try {
      for (;;) {
        const next = this.queuedViewports.get(key)
        if (!next) return
        this.queuedViewports.delete(key)
        const generation = this.pages.get(key)?.page.control?.generation
        await this.setViewport(key, next).catch(error => {
          if (this.pages.get(key)?.page.control?.generation === generation) onError(error)
        })
      }
    } finally {
      this.applyingViewports.delete(key)
      this.requestedViewports.delete(key)
    }
  }

  requestedViewport(key: string | null): BrowserViewport | null {
    return key ? this.requestedViewports.get(key) ?? null : null
  }

  async changeControl({ serverId, page }: BrowserPageEntry): Promise<void> {
    const action = browserControlAction(page)
    if (!page.control || !action) return
    try {
      await hosts.get(serverId).setBrowserControl(page.browserPageId, action, page.control.generation)
    } catch (error) {
      void this.loadPages(serverId).catch(() => {})
      throw error
    }
  }

  setAppearance(key: string, appearance: BrowserAppearance): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserSetAppearance(path, appearance)
  }

  attachSurface(key: string, webContentsId: number): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserAttachSurface(path, webContentsId)
  }

  detachSurface(key: string, reason?: BrowserDetachReason): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserDetachSurface(path, reason)
  }

  reportSurface(key: string, report: BrowserSurfaceReport): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserReportSurface(path, report)
  }

  clearProfile(serverId: string, projectRoot: string | undefined, profileId: string): Promise<void> {
    return serverConnections.apiFor(serverId).browserClearProfile(projectRoot, profileId)
  }

  get devicePersonKey(): string | undefined {
    const info = hosts.device?.serverInfo
    return info?.state === 'ready' ? info.value.userId : undefined
  }

  watchNotice({ serverId, page }: BrowserPageEntry): string | null {
    return browserWatchNotice(page, hosts.get(serverId).serverInfoRecord?.userId)
  }

  profileSets = new SvelteMap<string, BrowserProfileSet>()
  private profileLoads = new Map<string, Promise<BrowserProfileSet>>()

  profileKey(serverId: string, projectRoot: string | undefined): string {
    return hostKey(serverId, projectRoot ?? '')
  }

  profilesFor(serverId: string, projectRoot: string | undefined): BrowserProfileSet | null {
    return this.profileSets.get(this.profileKey(serverId, projectRoot)) ?? null
  }

  loadProfiles(serverId: string, projectRoot: string | undefined): Promise<BrowserProfileSet> {
    const key = this.profileKey(serverId, projectRoot)
    const running = this.profileLoads.get(key)
    if (running) return running
    const loading = serverConnections.apiFor(serverId).browserListProfiles(projectRoot)
      .then((set) => {
        this.profileSets.set(key, set)
        return set
      })
      .finally(() => {
        if (this.profileLoads.get(key) === loading) this.profileLoads.delete(key)
      })
    this.profileLoads.set(key, loading)
    return loading
  }

  async createProfile(serverId: string, projectRoot: string | undefined, name: string): Promise<BrowserProfileSet> {
    return this.adopt(serverId, await serverConnections.apiFor(serverId).browserCreateProfile(projectRoot, name))
  }

  async renameProfile(
    serverId: string,
    projectRoot: string | undefined,
    profileId: string,
    name: string,
  ): Promise<BrowserProfileSet> {
    return this.adopt(
      serverId,
      await serverConnections.apiFor(serverId).browserRenameProfile(projectRoot, profileId, name),
    )
  }

  async deleteProfile(
    serverId: string,
    projectRoot: string | undefined,
    profileId: string,
  ): Promise<BrowserProfileSet> {
    return this.adopt(serverId, await serverConnections.apiFor(serverId).browserDeleteProfile(projectRoot, profileId))
  }

  async setDefaultProfile(
    serverId: string,
    projectRoot: string | undefined,
    profileId: string,
  ): Promise<BrowserProfileSet> {
    return this.adopt(
      serverId,
      await serverConnections.apiFor(serverId).browserSetDefaultProfile(projectRoot, profileId),
    )
  }

  private adopt(serverId: string, set: BrowserProfileSet): BrowserProfileSet {
    this.profileSets.set(this.profileKey(serverId, set.projectRoot), set)
    return set
  }

  cookiePromptDeferred = $state(false)

  cookieSources(serverId: string): Promise<BrowserCookieSourceScan> {
    return serverConnections.apiFor(serverId).browserListCookieSources()
  }

  requestCookieAccess(serverId: string, sourceId: string): Promise<void> {
    return serverConnections.apiFor(serverId).browserRequestCookieAccess(sourceId)
  }

  importCookies(serverId: string, request: BrowserCookieImportRequest): Promise<BrowserCookieImportResult> {
    return serverConnections.apiFor(serverId).browserImportCookies(request)
  }

  subscribeFrames(
    key: string,
    onFrame: BrowserFrameListener,
    onError: (error: Error) => void,
    caps: BrowserFrameCaps | null,
  ): BrowserFrameWatch {
    const { serverId, path } = splitHostKey(key)
    const listenerId = Symbol(key)
    let active = this.activeFrameSubscriptions.get(key)
    if (!active) {
      active = { errorListeners: new Map(), caps: new Map(), sentCaps: null, capsTimer: null }
      this.activeFrameSubscriptions.set(key, active)
    }
    active.errorListeners.set(listenerId, onError)
    if (caps) active.caps.set(listenerId, caps)
    const off = serverConnections.framesFor(serverId).subscribe(path, (header, data) => {
      this.cachedFrames.set(key, { header, data })
      onFrame(header, data)
    })
    if (active.errorListeners.size === 1) this.startFrameSubscription(key)
    else this.scheduleFrameCaps(key)
    return {
      setCaps: (next) => {
        const current = this.activeFrameSubscriptions.get(key)
        if (!current?.errorListeners.has(listenerId)) return
        current.caps.set(listenerId, next)
        this.scheduleFrameCaps(key)
      },
      stop: () => {
        off()
        const current = this.activeFrameSubscriptions.get(key)
        current?.errorListeners.delete(listenerId)
        current?.caps.delete(listenerId)
        if (current?.errorListeners.size) return
        if (current?.capsTimer) clearTimeout(current.capsTimer)
        this.activeFrameSubscriptions.delete(key)
        void serverConnections.apiFor(serverId).browserUnsubscribeFrames(path).catch(() => {})
      },
    }
  }

  private startFrameSubscription(key: string): void {
    const { serverId, path } = splitHostKey(key)
    const active = this.activeFrameSubscriptions.get(key)
    const caps = active ? largestFrameCaps(active.caps.values()) : null
    if (active) active.sentCaps = caps
    void serverConnections.apiFor(serverId).browserSubscribeFrames(path, caps ?? undefined).catch((error: Error) => {
      const active = this.activeFrameSubscriptions.get(key)
      if (!active) return
      for (const listener of active.errorListeners.values()) listener(error)
    })
  }

  private scheduleFrameCaps(key: string): void {
    const active = this.activeFrameSubscriptions.get(key)
    if (!active || active.capsTimer) return
    active.capsTimer = setTimeout(() => {
      active.capsTimer = null
      if (this.activeFrameSubscriptions.get(key) !== active) return
      const largest = largestFrameCaps(active.caps.values())
      if (!largest) return
      const sent = active.sentCaps
      if (sent && largest.maxWidth <= sent.maxWidth && largest.maxHeight <= sent.maxHeight) return
      const next = sent ? largestFrameCaps([sent, largest])! : largest
      active.sentCaps = next
      const { serverId, path } = splitHostKey(key)
      void serverConnections.apiFor(serverId).browserSetFrameCaps(path, next).catch(() => {})
    }, FRAME_CAPS_SETTLE_MS)
  }

  private restoreFrameSubscriptions(serverId: string): void {
    for (const key of this.activeFrameSubscriptions.keys()) {
      const target = splitHostKey(key)
      if (target.serverId !== serverId) continue
      void serverConnections.apiFor(serverId).browserUnsubscribeFrames(target.path)
        .catch(() => {})
        .then(() => {
          if (this.activeFrameSubscriptions.has(key)) this.startFrameSubscription(key)
        })
    }
  }

  cachedFrame(key: string): CachedBrowserFrame | null {
    return this.cachedFrames.get(key) ?? null
  }

  captureEvidence(key: string, attach?: BrowserEvidenceTarget, caption?: string, sessionId?: string): Promise<BrowserEvidence> {
    const { serverId, path } = splitHostKey(key)
    const request: BrowserCaptureRequest = { browserPageId: path }
    if (attach) request.attach = attach
    if (caption) request.caption = caption
    if (sessionId) request.sessionId = sessionId
    return serverConnections.apiFor(serverId).browserCaptureEvidence(request)
  }

  evidenceOptions(key: string): Promise<BrowserEvidenceOptions> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserEvidenceOptions(path)
  }

  recordingRequests = new SvelteMap<string, 'starting' | 'stopping'>()
  recordingErrors = new SvelteMap<string, string>()
  private startedRecordings = new Set<string>()
  onRecordingSaved: ((serverId: string, result: BrowserRecordingResult) => void) | null = null

  recordingRequest(key: string | null): 'starting' | 'stopping' | null {
    return key ? this.recordingRequests.get(key) ?? null : null
  }

  async startRecording(serverId: string, browserPageId: string, sessionId?: string): Promise<void> {
    const key = hostKey(serverId, browserPageId)
    if (this.recordingRequests.has(key)) return
    this.recordingRequests.set(key, 'starting')
    this.recordingErrors.delete(key)
    try {
      const state = await serverConnections.apiFor(serverId).browserRecordingStart(browserPageId, sessionId)
      if (state.startedBy === 'user') this.startedRecordings.add(key)
    } catch (error) {
      this.recordingErrors.set(key, error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      this.recordingRequests.delete(key)
    }
  }

  async stopRecording(
    serverId: string,
    browserPageId: string,
    attach?: BrowserEvidenceTarget,
  ): Promise<BrowserRecordingResult | null> {
    const key = hostKey(serverId, browserPageId)
    if (this.recordingRequests.get(key) === 'stopping') return null
    this.startedRecordings.delete(key)
    this.recordingRequests.set(key, 'stopping')
    this.recordingErrors.delete(key)
    const request: BrowserRecordingStopRequest = { browserPageId }
    if (attach) request.attach = attach
    try {
      const result = await serverConnections.apiFor(serverId).browserRecordingStop(request)
      this.onRecordingSaved?.(serverId, result)
      return result
    } catch (error) {
      this.recordingErrors.set(key, error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      this.recordingRequests.delete(key)
    }
  }

  private collectEndedRecording(serverId: string, browserPageId: string): void {
    const key = hostKey(serverId, browserPageId)
    if (!this.startedRecordings.has(key)) return
    void this.stopRecording(serverId, browserPageId).catch(() => {
      this.recordingErrors.delete(key)
    })
  }

  openDevTools(key: string): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserOpenDevTools(path)
  }

  annotations = new SvelteMap<string, BrowserAnnotationState>()

  annotationsFor(key: string | null): BrowserAnnotationState | null {
    return key ? this.annotations.get(key) ?? null : null
  }

  async setAnnotationTool(key: string, tool: BrowserAnnotationTool | null): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    const state = await serverConnections.apiFor(serverId).browserSetAnnotationTool(path, tool)
    this.annotations.set(key, state)
  }

  async refreshAnnotations(key: string): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    this.annotations.set(key, await serverConnections.apiFor(serverId).browserAnnotationState(path))
  }

  async annotate(key: string, op: BrowserAnnotateOp): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    this.annotations.set(key, await serverConnections.apiFor(serverId).browserAnnotate(path, op))
  }

  async revealMark(key: string, pageURL: string | undefined, mark: BrowserMark): Promise<void> {
    const entry = this.pages.get(key)
    if (pageURL && entry && entry.page.url !== pageURL) {
      await this.navigate(key, { kind: 'goto', url: pageURL })
    }
    if (!mark.rect) return
    await this.annotate(key, {
      kind: 'reveal',
      tool: mark.tool,
      pin: mark.pin,
      rect: mark.rect,
      path: mark.path,
      scroll: mark.scroll,
      ref: mark.ref,
      identifier: mark.identifier,
    })
  }

  async browserAnnotationRegion(
    key: string,
    rect: { x: number; y: number; width: number; height: number } | null,
  ): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    await serverConnections.apiFor(serverId).browserAnnotate(path, {
      kind: 'browserRegion',
      rect,
    })
  }

  interact(key: string, op: BrowserInteractOp): Promise<BrowserInteractResult> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserInteract(path, op)
  }
}

export const browserStore = new BrowserStore()
