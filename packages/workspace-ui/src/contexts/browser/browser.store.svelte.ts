import { checkoutStore } from '../git/checkout.store.svelte'
import { browserPageForCheckout } from '@solus/contracts/browser-checkout'
import { SvelteMap } from 'svelte/reactivity'
import { largestFrameCaps, resolveViewport } from '@solus/contracts/browser-types'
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

/**
 * The renderer's mirror of the server-owned browser registry.
 *
 * Pages are not created here and their state is not decided here — the host
 * owns both, so an agent driving a page and a user watching it never disagree.
 * What this store adds is client identity: which host a page belongs to, which
 * one the pane is showing, and which client surface currently renders it.
 */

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
  /** Each mounted surface's pane in device pixels. One remote watch serves
   *  them all, so the host is told the largest. */
  caps: Map<symbol, BrowserFrameCaps>
  sentCaps: BrowserFrameCaps | null
  capsTimer: ReturnType<typeof setTimeout> | null
}

/** One surface's watch on a page's frames. */
export interface BrowserFrameWatch {
  /** The surface's pane changed size, in device pixels. */
  setCaps(caps: BrowserFrameCaps): void
  stop(): void
}

/** A pane drag reports a size every frame, and each change the host acts on
 *  restarts the stream. Waiting for the drag to settle sends one. */
const FRAME_CAPS_SETTLE_MS = 150

export class BrowserStore {
  /** Keyed by `hostKey(serverId, browserPageId)`: a page id is only unique
   *  within its host, and two hosts can serve the same worktree name. */
  pages = new SvelteMap<string, BrowserPageEntry>()
  targetsByServer = new SvelteMap<string, BrowserDiscoveredTarget[]>()
  /** The page the pane is showing, as a host key. */
  activeKey = $state<string | null>(null)
  loadingTargets = $state(false)
  /** Sizes a gesture asked for, newest per page, and the pages already applying
   *  one. Not reactive: no geometry is drawn from a size still in flight. */
  private queuedViewports = new Map<string, BrowserViewportRequest>()
  private applyingViewports = new Set<string>()
  /** A reconnect can start a new list while an older request is still in
   *  flight. Only the newest answer for a host may reconcile its pages. */
  private pageLoadVersions = new Map<string, number>()
  /** The latest compressed frame per streamed page. A hidden page stops its
   *  subscription, but keeping this one JPEG lets the next selection paint at
   *  once instead of replacing a useful picture with a loading skeleton. */
  private cachedFrames = new Map<string, CachedBrowserFrame>()
  /** One host-side watch per page on this client. Multiple mounted views can show
   *  the page, but the binary subscriber already fans one incoming frame out to
   *  each canvas. Keeping the remote watch singular also lets reconnect reset
   *  it without leaking a second server-side reference. */
  private activeFrameSubscriptions = new Map<string, ActiveFrameSubscription>()
  /**
   * The size a gesture is asking for right now, resolved the way the host will
   *  resolve it — clamped included, so a drag past the limit shows the number it
   *  will actually get.
   *
   * Read only by the chrome that *states* the size. The stage frame and the
   * guest stay on the viewport the host confirmed, so the picture is never a
   * rendering at a size it is not; but the numbers are the user's own request,
   * and making them wait for a round trip is what made a drag feel detached
   * from the pointer.
   */
  private requestedViewports = new SvelteMap<string, BrowserViewport>()

  /** Set by the shell: a page asked for a surface, so open the browser pane on
   *  it. Explicitly invoked by whoever called `browserOpen` — never a
   *  background auto-open. `sessionId` names the session that asked. */
  onSurfaceRequested: ((key: string, sessionId: string | undefined) => void) | null = null

  get entries(): BrowserPageEntry[] {
    return [...this.pages.values()].map((entry) => this.projectEntry(entry)).sort((a, b) => a.page.createdAt - b.page.createdAt)
  }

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
        this.adoptPage(serverId, page)
      }),
      subscribeAllHosts('browser.pageClosed', (serverId, { browserPageId }) => {
        this.forget(hostKey(serverId, browserPageId))
        // Closing the page ends its recording, and the host keeps the file.
        this.collectEndedRecording(serverId, browserPageId)
      }),
      subscribeAllHosts('browser.surfaceRequested', (serverId, { browserPageId, sessionId }) => {
        this.onSurfaceRequested?.(hostKey(serverId, browserPageId), sessionId)
      }),
      // Whole set rather than a delta: two mounted clients offering different
      // identities for one project is the failure this prevents.
      // The host sends it only to the profiles' owner.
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
    // A limit can end a recording while this client is disconnected, so the
    // list is checked for ended recordings the same way an event is.
    for (const page of pages) this.adoptPage(serverId, page)
    if (!this.activeKey && pages[0]) this.activeKey = hostKey(serverId, pages[0].browserPageId)
  }

  private adoptPage(serverId: string, page: BrowserPage): void {
    const key = hostKey(serverId, page.browserPageId)
    const previous = this.pages.get(key)?.page
    const wasRecording = !!previous?.recording
    this.pages.set(key, { serverId, page })
    // A popup opened from the page this client shows is what the person must
    // look at next: a sign-in waits in it (docs/plans/browser-popups.md).
    if (!previous && page.openerPageId && this.activeKey === hostKey(serverId, page.openerPageId)) {
      this.activeKey = key
    }
    if (wasRecording && !page.recording) this.collectEndedRecording(serverId, page.browserPageId)
    // Only a download that finished while this client watched is announced; a
    // page read after a reconnect keeps its old ones in the page menu.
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

  /** Save a page's download to this device, through a link the host signs. */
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

  /**
   * Give the page's file chooser files from this device, or cancel it with null.
   * Each file goes to the host first, through a link the host signs for this
   * page's own upload folder; the page then gets the host's copies.
   */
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

  async open(serverId: string, request: BrowserOpenRequest): Promise<string> {
    const page = await serverConnections.apiFor(serverId).browserOpen(request)
    const key = hostKey(serverId, page.browserPageId)
    this.pages.set(key, { serverId, page })
    this.activeKey = key
    return key
  }

  private readonly snapshotPages = new Map<string, string>()

  /** Captures survive page closure. Refresh the host before reusing the id. */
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

  /** Ask the host to close a page. The host may refuse (ADR 0024); nothing is
   *  forgotten locally until it says the page is gone. */
  async close(key: string, options: { force?: boolean } = {}): Promise<BrowserCloseResult> {
    const { serverId, path } = splitHostKey(key)
    const result = await serverConnections.apiFor(serverId).browserClose(path, options.force)
    if (result.closed) this.forget(key)
    return result
  }

  /** Drop a page and, when it was the one showing, fall back to another rather
   *  than leaving the pane pointing at nothing. */
  private forget(key: string): void {
    const openerPageId = this.pages.get(key)?.page.openerPageId
    this.pages.delete(key)
    // A size the user asked for on the way out has nowhere to land.
    this.queuedViewports.delete(key)
    this.requestedViewports.delete(key)
    this.annotations.delete(key)
    this.cachedFrames.delete(key)
    this.recordingErrors.delete(key)
    if (this.activeKey !== key) return
    // A popup that closed returns the person to the page that opened it.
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

  /**
   * Ask for a size from a gesture: an edge being dragged, or a pane being
   * resized under a filling page.
   *
   * A gesture produces a size per frame, and each one is real device emulation
   * on the host. Sizes are coalesced rather than queued — while one is being
   * applied the rest collapse to the newest, so the page follows the pointer and
   * the host never works through a backlog of viewports the user already left.
   */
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
        await this.setViewport(key, next).catch(onError)
      }
    } finally {
      this.applyingViewports.delete(key)
      // The last request has been answered, so the page's own viewport is the
      // current one and the chrome goes back to reading it.
      this.requestedViewports.delete(key)
    }
  }

  /** The size being asked for, while one is in flight. */
  requestedViewport(key: string | null): BrowserViewport | null {
    return key ? this.requestedViewports.get(key) ?? null : null
  }

  setAppearance(key: string, appearance: BrowserAppearance): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserSetAppearance(path, appearance)
  }

  /** Hand this client's mounted `<webview>` to the host that owns the page.
   *  Only meaningful for the desktop's own local host, where the server can
   *  reach the guest in-process. */
  attachSurface(key: string, webContentsId: number): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserAttachSurface(path, webContentsId)
  }

  /** `crashed` is the client saying the guest died rather than that the pane
   *  closed — the page has no surface either way, but only one of them is
   *  waiting for the next pane. */
  detachSurface(key: string, reason?: BrowserDetachReason): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserDetachSurface(path, reason)
  }

  reportSurface(key: string, report: BrowserSurfaceReport): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserReportSurface(path, report)
  }

  /** Forget the caller's persistent login in one profile of a project. The way
   *  out of the profile that survives restarts.
   *
   *  Addressed by project and profile rather than by page: a profile belongs to
   *  a person in a project, not to whichever page happens to be open. The host
   *  takes the person from the connection, so this clears only the caller's jar. */
  clearProfile(serverId: string, projectRoot: string | undefined, profileId: string): Promise<void> {
    return serverConnections.apiFor(serverId).browserClearProfile(projectRoot, profileId)
  }

  /** Who this client is on its own desktop host: the person whose pages it may
   *  host natively. Undefined until the host says, and on web and mobile. */
  get devicePersonKey(): string | undefined {
    const info = hosts.device?.serverInfo
    return info?.state === 'ready' ? info.value.userId : undefined
  }

  /** A project's named browser identities, mirrored per host: the same
   *  repository path on a laptop and on a server holds two unrelated jars. */
  profileSets = new SvelteMap<string, BrowserProfileSet>()
  /** One in-flight load per project, so a pane, a toolbar, and a picker asking
   *  at once produce a single round trip rather than three. */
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

  /** Deleting signs the profile out for good. The host refuses while a page is
   *  still open on it, so a live login cannot be lost to one mis-click. */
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

  /** "Not now" on the browser's "Stay signed in" prompt: it stays away until
   *  this client restarts, in every browser pane. "Don't show again" is a device
   *  setting instead. */
  cookiePromptDeferred = $state(false)

  /** Which browsers on the *host* could be imported from. Not cached: a scan
   *  reads the disk, and the answer changes as the user's browsers write. */
  cookieSources(serverId: string): Promise<BrowserCookieSourceScan> {
    return serverConnections.apiFor(serverId).browserListCookieSources()
  }

  /** Open, on the host, the operating-system setting that grants access to a
   *  blocked source. The host chooses where; the client names only the source. */
  requestCookieAccess(serverId: string, sourceId: string): Promise<void> {
    return serverConnections.apiFor(serverId).browserRequestCookieAccess(sourceId)
  }

  importCookies(serverId: string, request: BrowserCookieImportRequest): Promise<BrowserCookieImportResult> {
    return serverConnections.apiFor(serverId).browserImportCookies(request)
  }

  /**
   * Start receiving streamed frames for a page, and stop with the returned
   * watch. This is how a client with no native surface — web, mobile — sees a
   * page: it subscribes to the pixels here and asks the host to start producing
   * them. The host streams only while subscribed, so a surface that unsubscribes
   * when its pane hides costs nothing on the wire. `caps` is the pane in device
   * pixels, so the host sends no more than the pane can show; null before the
   * pane has a size.
   *
   * The subscribe RPC can fail (a remote host with no headless engine cannot
   * stream); that answer belongs to the surface that asked, so it is reported
   * rather than swallowed.
   */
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

  /**
   * Tell the host when this client's largest pane grows.
   *
   * Only growth is sent. A pane that shrinks keeps its sharper stream, so a
   * drag back and forth does not restart it, and the host shrinks the stream
   * when the watch ends instead.
   */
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

  /** A phone can sleep past the host's client-expiry window while this Svelte
   *  tree stays mounted. Reset the old watch when the socket returns: unsubscribe
   *  is harmless if the host already expired it, and prevents a retained watch
   *  from gaining a duplicate reference before the fresh subscribe. */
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

  /**
   * Take the page's picture and file it.
   *
   * The same host call an agent's snapshot uses, so a capture the user took by
   * hand and a capture an agent took are the same kind of thing in the same
   * store — which is the point of the evidence loop.
   */
  captureEvidence(key: string, attach?: BrowserEvidenceTarget, caption?: string, sessionId?: string): Promise<BrowserEvidence> {
    const { serverId, path } = splitHostKey(key)
    const request: BrowserCaptureRequest = { browserPageId: path }
    if (attach) request.attach = attach
    if (caption) request.caption = caption
    if (sessionId) request.sessionId = sessionId
    return serverConnections.apiFor(serverId).browserCaptureEvidence(request)
  }

  /** What this page could be filed against. Only the host knows: the pull
   *  request belongs to the branch the page's worktree is on. */
  evidenceOptions(key: string): Promise<BrowserEvidenceOptions> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserEvidenceOptions(path)
  }

  /**
   * Recording.
   *
   * Whether a page records is page state (`page.recording`), so every client
   * sees it. This store adds only what one client knows: a start or stop it is
   * waiting on, the last error, and which recordings it started. A limit or a
   * page close ends a recording on the host; the client that started it then
   * asks for the saved file once, so the user still gets it in the composer.
   */
  recordingRequests = new SvelteMap<string, 'starting' | 'stopping'>()
  recordingErrors = new SvelteMap<string, string>()
  private startedRecordings = new Set<string>()
  /** Set by the shell to offer actions for a saved recording. */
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

  /** Stop, save, and hand the file to `onRecordingSaved`. Resolves null when
   *  a stop for this page is already in flight. */
  async stopRecording(
    serverId: string,
    browserPageId: string,
    attach?: BrowserEvidenceTarget,
  ): Promise<BrowserRecordingResult | null> {
    const key = hostKey(serverId, browserPageId)
    if (this.recordingRequests.get(key) === 'stopping') return null
    // Deleted before the call: the host clears `page.recording` before it
    // answers, and that event must not start a second stop.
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

  /** A recording this client started ended without a stop from this client:
   *  a limit or a page close. Ask for the saved file once. When an agent or
   *  another client stopped it, the host has nothing to return; that is not
   *  an error the user must see. */
  private collectEndedRecording(serverId: string, browserPageId: string): void {
    const key = hostKey(serverId, browserPageId)
    if (!this.startedRecordings.has(key)) return
    void this.stopRecording(serverId, browserPageId).catch(() => {
      this.recordingErrors.delete(key)
    })
  }

  /** Open the browser's own DevTools on this page's guest. Costs the CDP
   *  session while it is open, which the page reports as `devToolsOpen`. */
  openDevTools(key: string): Promise<void> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserOpenDevTools(path)
  }

  /**
   * The marks the user has made on a page.
   *
   * Held in the guest rather than here, because the overlay that captures them
   * is injected into the page — so this store caches the last read rather than
   * owning the state, and the pane re-reads while a tool is armed. A reload
   * clears the marks, which is why nothing here tries to restore them.
   */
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

  /**
   * Take a page back to a mark that was sent from it: the address it was made
   * on, then the mark itself, drawn until the user next touches the page. A
   * mark sent before its geometry was carried can only bring back the address.
   */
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

  /** Paint transient box-selection feedback in the guest without rebuilding
   *  the pane's durable annotation state for every remote pointer update. */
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

  /** Forward one input to the page's guest. A streamed surface maps a pointer to
   *  a CSS-viewport coordinate and sends `clickAt`/`scrollAt`; the same path the
   *  agent verbs use, one page, one owner. */
  interact(key: string, op: BrowserInteractOp): Promise<BrowserInteractResult> {
    const { serverId, path } = splitHostKey(key)
    return serverConnections.apiFor(serverId).browserInteract(path, op)
  }
}

export const browserStore = new BrowserStore()
