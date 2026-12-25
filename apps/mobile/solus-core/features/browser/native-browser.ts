import { browserStartSections } from '@solus/client-core/browser-start'
import type { LibraryRequest } from '@solus/contracts/browser-library'
import { addressProblem, navigableAddress } from "@solus/client-core/browser-address"
import type { BrowserFrameListener } from '@solus/client-core/browser-frame-subscriber'
import {
  browserControlAction,
  browserInputNotice,
  browserWatchNotice,
  largestFrameCaps,
  type BrowserAppearance,
  type BrowserBasicAuthAnswer,
  type BrowserCloseResult,
  type BrowserDialogAnswer,
  type BrowserDownload,
  type BrowserFrameCaps,
  type BrowserInteractOp,
  type BrowserInteractResult,
  type BrowserNavigateOp,
  type BrowserPage,
  type BrowserViewportRequest,
} from '@solus/contracts/browser-types'
import { serverInfoAllows, type HostConnection } from '../hosts/host-connections'
import { Listeners } from '../../lib/listeners'
import type { AttachmentIo, PickedFile } from '../conversation/lib/attachments'

export interface BrowserReveal {
  readonly browserPageId: string
  readonly sessionId: string | undefined
  readonly requestId: number
}

interface HostBrowser {
  readonly connection: HostConnection
  readonly sessionsByPage: Map<string, Set<string>>
  pagesBySession: ReadonlyMap<string, readonly BrowserPage[]>
  loading?: symbol
  pages: readonly BrowserPage[]
  libraryRevision: number
  defaultProfileId?: string
  loaded: boolean
  error: string | null
  reveal: BrowserReveal | null
  epoch: number
  stop: () => void
}

interface FrameListener {
  readonly onFrame: BrowserFrameListener
  readonly onError: (error: Error) => void
  caps: BrowserFrameCaps | null
}

interface FrameWatch {
  readonly hostId: string
  readonly browserPageId: string
  readonly listeners: Map<symbol, FrameListener>
  sentCaps: BrowserFrameCaps | null
}

export interface BrowserFrameWatch {
  setCaps(caps: BrowserFrameCaps): void
  stop(): void
}

export class NativeBrowser {
  readonly changes = new Listeners()
  private readonly hosts = new Map<string, HostBrowser>()
  private readonly frameWatches = new Map<string, FrameWatch>()
  private revealRequests = 0

  constructor(
    private readonly connectionFor: (hostId: string) => HostConnection | null,
    private readonly uploadFile: AttachmentIo['uploadFile'] | null = null,
  ) {}

  pagesOf = (hostId: string): readonly BrowserPage[] => this.hosts.get(hostId)?.pages ?? NO_PAGES
  sessionPages(hostId: string, sessionId: string): readonly BrowserPage[] {
    return this.hosts.get(hostId)?.pagesBySession.get(sessionId) ?? NO_PAGES
  }

  private publishPages(host: HostBrowser) {
    const grouped = new Map<string, BrowserPage[]>()
    for (const page of host.pages) {
      for (const session of host.sessionsByPage.get(page.browserPageId) ?? []) {
        const pages = grouped.get(session)
        if (pages) pages.push(page)
        else grouped.set(session, [page])
      }
    }
    const next = new Map<string, readonly BrowserPage[]>()
    for (const [session, pages] of grouped) {
      const previous = host.pagesBySession.get(session)
      next.set(session, previous && previous.length === pages.length &&
        pages.every((page, index) => page === previous[index]) ? previous : pages)
    }
    host.pagesBySession = next
    this.changes.notify()
  }

  watchNotice(hostId: string, page: BrowserPage): string | null {
    return this.accessNotice(hostId, page) ?? browserInputNotice(page)
  }

  accessNotice(hostId: string, page: BrowserPage): string | null {
    return browserWatchNotice(page, this.connectionFor(hostId)?.facts.value('serverInfo')?.userId)
  }

  async changeControl(hostId: string, page: BrowserPage): Promise<void> {
    const action = browserControlAction(page)
    if (!page.control || !action) return
    const host = this.host(hostId)
    const epoch = host.epoch
    try {
      await host.connection.api.browserSetControl(page.browserPageId, action, page.control.generation)
    } catch (error) {
      if (this.hosts.get(hostId) !== host || host.epoch !== epoch) return
      void this.load(hostId)
      throw error
    }
  }

  private associate(host: HostBrowser, pageId: string, sessionId?: string): void {
    if (!sessionId) return
    const sessions = host.sessionsByPage.get(pageId) ?? new Set<string>()
    sessions.add(sessionId)
    host.sessionsByPage.set(pageId, sessions)
  }

  loadedOf = (hostId: string): boolean => this.hosts.get(hostId)?.loaded ?? false
  errorOf = (hostId: string): string | null => this.hosts.get(hostId)?.error ?? null
  revealOf = (hostId: string): BrowserReveal | null => this.hosts.get(hostId)?.reveal ?? null

  libraryRevision(hostId: string) {
    return this.hosts.get(hostId)?.libraryRevision ?? 0
  }

  async bookmarks(hostId: string, request: import('@solus/contracts/browser-library').BookmarkImport) {
    const host = this.host(hostId)
    const epoch = host.epoch
    const result = await host.connection.api.browserBookmarkSources(request)
    if (this.hosts.get(hostId) !== host || epoch !== host.epoch) throw new Error('Browser connection changed.')
    return result
  }

  async prepareCookieImport(hostId: string, page: BrowserPage) {
    if (page.temporaryId || page.target.kind !== 'url') throw new Error('Open a regular browser tab first.')
    const host = this.host(hostId)
    const { connection, epoch } = host
    const { projectRoot } = page.target
    const { profileId } = page
    const checkAccess = () => {
      if (this.hosts.get(hostId) !== host || host.epoch !== epoch || connection !== this.connectionFor(hostId)) {
        throw new Error('Browser connection changed.')
      }
      const info = connection.facts.get('serverInfo')
      if (info.state !== 'ready' || !serverInfoAllows(info, 'host.admin')) {
        throw new Error('Only a host administrator can import cookies.')
      }
    }
    checkAccess()
    const [profiles, scan] = await Promise.all([
      connection.api.browserListProfiles(projectRoot),
      connection.api.browserListCookieSources(),
    ])
    checkAccess()
    const profile = profiles.profiles.find(candidate => candidate.id === profileId)
    if (!profile) throw new Error('This browser profile no longer exists.')
    return {
      profileName: profile.name,
      scan,
      requestAccess: async (sourceId: string) => {
        checkAccess()
        await connection.api.browserRequestCookieAccess(sourceId)
        checkAccess()
      },
      importCookies: async (sourceId: string) => {
        checkAccess()
        const result = await connection.api.browserImportCookies({ sourceId, projectRoot, profileId, consent: true })
        checkAccess()
        return result
      },
    }
  }

  async startPage(hostId: string, projectId?: string) {
    const host = this.host(hostId)
    const epoch = host.epoch
    const revision = host.libraryRevision
    const { defaultProfileId } = await host.connection.api.browserListProfiles()
    if (this.hosts.get(hostId) !== host || epoch !== host.epoch || host.connection !== this.connectionFor(hostId)) throw new Error('Browser connection changed.')
    if (revision === host.libraryRevision) host.defaultProfileId = defaultProfileId
    return browserStartSections({ projectId, profileId: defaultProfileId }, request => this.library(hostId, request))
  }

  async library(hostId: string, request: LibraryRequest) {
    const host = this.host(hostId)
    const epoch = host.epoch
    if (!request.profileId && !request.projectRoot) {
      const profileId = host.defaultProfileId ?? (await host.connection.api.browserListProfiles()).defaultProfileId
      if (this.hosts.get(hostId) !== host || epoch !== host.epoch || host.connection !== this.connectionFor(hostId)) throw new Error('Browser connection changed.')
      request = { ...request, profileId }
    }
    const result = await host.connection.api.browserLibrary(request)
    if (this.hosts.get(hostId) !== host || epoch !== host.epoch || host.connection !== this.connectionFor(hostId)) throw new Error('Browser connection changed.')
    return result
  }

  private host(hostId: string): HostBrowser {
    const connection = this.connectionFor(hostId)
    if (!connection) throw new Error('This host is not connected.')
    const current = this.hosts.get(hostId)
    if (current?.connection === connection) return current
    this.forgetHost(hostId)
    const host: HostBrowser = { connection, sessionsByPage: new Map(), pagesBySession: new Map(), pages: NO_PAGES, libraryRevision: 0, loaded: false, error: null, reveal: null, epoch: 0, stop: () => {} }
    const stops = [
      connection.events.subscribe('browser.profilesChanged', ({ profiles }) => {
        if (profiles.projectRoot) return
        host.defaultProfileId = profiles.defaultProfileId
        host.libraryRevision++
        this.changes.notify()
      }),
      connection.events.subscribe('browser.libraryChanged', () => {
        host.libraryRevision++
        this.changes.notify()
      }),
      connection.events.subscribe('browser.pageChanged', ({ page }) => this.adopt(host, page)),
      connection.events.subscribe('browser.pageClosed', ({ browserPageId }) => {
        host.sessionsByPage.delete(browserPageId)
        host.pages = host.pages.filter((page) => page.browserPageId !== browserPageId)
        this.publishPages(host)
      }),
      connection.events.subscribe('browser.surfaceRequested', ({ browserPageId, sessionId }) => {
        this.associate(host, browserPageId, sessionId)
        host.reveal = { browserPageId, sessionId, requestId: ++this.revealRequests }
        this.publishPages(host)
      }),
      connection.onReset(() => {
        host.epoch++
        host.defaultProfileId = undefined
        host.libraryRevision++
        host.loaded = false
        delete host.loading
        this.changes.notify()
      }),
      connection.onAccepted(() => {
        host.libraryRevision++
        this.changes.notify()
        void this.load(hostId)
        this.restoreFrames(hostId)
      }),
    ]
    host.stop = () => { for (const stop of stops) stop() }
    this.hosts.set(hostId, host)
    return host
  }

  private adopt(host: HostBrowser, page: BrowserPage): void {
    this.associate(host, page.browserPageId, page.agentUse?.sessionId)
    const index = host.pages.findIndex((candidate) => candidate.browserPageId === page.browserPageId)
    if ((host.pages[index]?.control?.generation ?? 0) > (page.control?.generation ?? 0)) return
    host.pages = index < 0 ? [...host.pages, page] : host.pages.map((candidate, at) => at === index ? page : candidate)
    this.publishPages(host)
  }

  ensureLoaded(hostId: string) {
    const host = this.hosts.get(hostId)
    if (host && host.connection === this.connectionFor(hostId) && (host.loading || (host.loaded && !host.error))) return
    void this.load(hostId)
  }

  async load(hostId: string): Promise<void> {
    let host: HostBrowser
    try { host = this.host(hostId) } catch { return }
    const request = Symbol()
    host.loading = request
    try {
      const pages = await host.connection.api.browserListPages()
      if (this.hosts.get(hostId) !== host || host.loading !== request) return
      const openIds = new Set(pages.map(page => page.browserPageId))
      for (const pageId of host.sessionsByPage.keys()) if (!openIds.has(pageId)) host.sessionsByPage.delete(pageId)
      for (const page of pages) this.associate(host, page.browserPageId, page.agentUse?.sessionId)
      const current = new Map(host.pages.map(page => [page.browserPageId, page]))
      host.pages = pages.map(page => {
        const known = current.get(page.browserPageId)
        return known?.control && known.control.generation > (page.control?.generation ?? 0) ? known : page
      }).sort((a, b) => a.createdAt - b.createdAt)
      host.loaded = true
      host.error = null
    } catch (error) {
      if (this.hosts.get(hostId) !== host || host.loading !== request) return
      host.loaded = true
      host.error = error instanceof Error ? error.message : String(error)
    }
    delete host.loading
    this.publishPages(host)
  }

  private api(hostId: string) { return this.host(hostId).connection.api }

  async openCopy(hostId: string, page: BrowserPage, temporary: boolean) {
    if (page.target.kind !== 'url') throw new Error('Open a website first.')
    const host = this.host(hostId)
    const opened = await host.connection.api.browserOpen({ target: { ...page.target, url: page.url }, profileId: page.profileId, temporary, requestSurface: true })
    if (this.hosts.get(hostId) === host) this.adopt(host, opened)
    return opened.browserPageId
  }

  async sitePermissions(hostId: string, pageId: string, change?: import('@solus/contracts/browser-types').SiteChange) {
    const host = this.host(hostId)
    const epoch = host.epoch
    const result = await host.connection.api.browserSitePermissions(pageId,change)
    if (host.epoch !== epoch || this.hosts.get(hostId) !== host) throw new Error('Browser connection changed.')
    return result
  }

  async passwords(hostId: string, request: import('@solus/contracts/browser-passwords').BrowserPasswordRequest) {
    const host = this.host(hostId)
    const epoch = host.epoch
    const result = await host.connection.api.browserPasswords(request)
    if (this.hosts.get(hostId) !== host || epoch !== host.epoch) throw new Error('Browser connection changed.')
    return result
  }

  async open(hostId: string, address: string, temporary = false): Promise<string> {
    const problem = addressProblem(address)
    if (problem) throw new Error(problem)
    const url = navigableAddress(address)
    if (!/^https?:\/\//i.test(url)) throw new Error("Enter an HTTP or HTTPS address.")
    const host = this.host(hostId)
    const page = await host.connection.api.browserOpen({ target: { kind: 'url', url }, temporary, requestSurface: true })
    if (this.hosts.get(hostId) === host) this.adopt(host, page)
    return page.browserPageId
  }

  navigate(hostId: string, browserPageId: string, op: BrowserNavigateOp): Promise<void> {
    return this.api(hostId).browserNavigate(browserPageId, op)
  }
  setViewport(hostId: string, browserPageId: string, request: BrowserViewportRequest): Promise<void> {
    return this.api(hostId).browserSetViewport(browserPageId, request)
  }
  setAppearance(hostId: string, browserPageId: string, appearance: BrowserAppearance): Promise<void> {
    return this.api(hostId).browserSetAppearance(browserPageId, appearance)
  }
  interact(hostId: string, browserPageId: string, op: BrowserInteractOp): Promise<BrowserInteractResult> {
    return this.api(hostId).browserInteract(browserPageId, op)
  }
  setZoom(hostId: string, browserPageId: string, zoomFactor: number): Promise<void> {
    return this.api(hostId).browserSetZoom(browserPageId, zoomFactor)
  }
  answerBasicAuth(hostId: string, browserPageId: string, answer: BrowserBasicAuthAnswer): Promise<boolean> {
    return this.api(hostId).browserAnswerBasicAuth(browserPageId, answer)
  }

  async answerDialog(hostId: string, browserPageId: string, answer: BrowserDialogAnswer): Promise<void> {
    await this.api(hostId).browserAnswerDialog(browserPageId, answer)
  }

  async answerFileChooser(hostId: string, browserPageId: string, files: readonly PickedFile[] | null): Promise<void> {
    const api = this.api(hostId)
    if (!files) {
      await api.browserAnswerFileChooser(browserPageId, null)
      return
    }
    if (!this.uploadFile) throw new Error('This phone cannot send files.')
    const hostPaths: string[] = []
    for (const file of files) {
      if (file.size === null) throw new Error(`The size of ${file.name} is unknown.`)
      const token = await api.browserFileUploadToken(browserPageId, { name: file.name, mime: file.mimeType ?? 'application/octet-stream', size: file.size })
      const status = await this.uploadFile(new URL(token.relativeUrl, this.httpBaseOf(hostId)).toString(), file.uri)
      if (status < 200 || status >= 300) throw new Error(`The host refused ${file.name} (${status}).`)
      hostPaths.push(token.hostPath)
    }
    await api.browserAnswerFileChooser(browserPageId, hostPaths)
  }

  async downloadUrl(hostId: string, download: BrowserDownload): Promise<string> {
    const signed = await this.api(hostId).assetCreateUrl(undefined, { assetId: download.assetId, name: download.fileName })
    return new URL(signed.relativeUrl, this.httpBaseOf(hostId)).toString()
  }

  private httpBaseOf(hostId: string): string {
    return this.host(hostId).connection.transport.serverUrl.replace(/^ws/, 'http')
  }

  close(hostId: string, browserPageId: string, force = false): Promise<BrowserCloseResult> {
    return this.api(hostId).browserClose(browserPageId, force)
  }

  watchFrames(
    hostId: string,
    browserPageId: string,
    onFrame: BrowserFrameListener,
    onError: (error: Error) => void,
  ): BrowserFrameWatch {
    const connection = this.host(hostId).connection
    const key = frameKey(hostId, browserPageId)
    const id = Symbol(key)
    let watch = this.frameWatches.get(key)
    const first = !watch
    if (!watch) {
      watch = { hostId, browserPageId, listeners: new Map(), sentCaps: null }
      this.frameWatches.set(key, watch)
    }
    const entry: FrameListener = { onFrame, onError, caps: null }
    watch.listeners.set(id, entry)
    const off = connection.transport.frames.subscribe(browserPageId, (header, data) => entry.onFrame(header, data))
    let subscribed = !first
    return {
      setCaps: (caps) => {
        const current = this.frameWatches.get(key)
        if (!current?.listeners.has(id)) return
        entry.caps = caps
        if (!subscribed) {
          subscribed = true
          this.subscribeFrames(hostId, browserPageId)
          return
        }
        const largest = largestCaps(current)
        const sent = current.sentCaps
        if (!largest || (sent && largest.maxWidth <= sent.maxWidth && largest.maxHeight <= sent.maxHeight)) return
        current.sentCaps = sent ? largestFrameCaps([sent, largest]) : largest
        if (current.sentCaps) void this.api(hostId).browserSetFrameCaps(browserPageId, current.sentCaps).catch(() => {})
      },
      stop: () => {
        off()
        const current = this.frameWatches.get(key)
        current?.listeners.delete(id)
        if (current?.listeners.size) return
        this.frameWatches.delete(key)
        void this.connectionFor(hostId)?.api.browserUnsubscribeFrames(browserPageId).catch(() => {})
      },
    }
  }

  private subscribeFrames(hostId: string, browserPageId: string): void {
    const watch = this.frameWatches.get(frameKey(hostId, browserPageId))
    if (!watch) return
    const caps = largestCaps(watch)
    watch.sentCaps = caps
    void this.api(hostId).browserSubscribeFrames(browserPageId, caps ?? undefined).catch((error: Error) => {
      const current = this.frameWatches.get(frameKey(hostId, browserPageId))
      for (const listener of current?.listeners.values() ?? []) listener.onError(error)
    })
  }

  private restoreFrames(hostId: string): void {
    for (const watch of this.frameWatches.values()) {
      if (watch.hostId !== hostId) continue
      void this.api(hostId).browserUnsubscribeFrames(watch.browserPageId)
        .catch(() => {})
        .then(() => this.subscribeFrames(hostId, watch.browserPageId))
    }
  }

  forgetHost(hostId: string): void {
    const host = this.hosts.get(hostId)
    if (!host) return
    host.stop()
    this.hosts.delete(hostId)
    this.changes.notify()
  }
}

const NO_PAGES: readonly BrowserPage[] = []

function frameKey(hostId: string, browserPageId: string): string {
  return `${hostId}\u0000${browserPageId}`
}

function largestCaps(watch: FrameWatch): BrowserFrameCaps | null {
  return largestFrameCaps([...watch.listeners.values()].flatMap((listener) => listener.caps ? [listener.caps] : []))
}
