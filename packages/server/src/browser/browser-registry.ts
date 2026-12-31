import { randomUUID } from 'crypto'
import { existsSync, realpathSync } from 'fs'
import { extname, join, sep } from 'path'
import type { Principal } from '../admission/principal'
import { browserPageVisibleTo, pageForViewer, visibleBrowserPages } from './page-audience'
import type { CheckoutService } from '../git/checkout-service'
import { browserPageForCheckout } from '@solus/contracts/browser-checkout'
import { z } from 'zod'
import {
  defaultViewport,
  BROWSER_BLANK_URL,
  BROWSER_MARK_TOOLS,
  BROWSER_FRAME_MAX_DIMENSION,
  BROWSER_FRAME_QUALITY,
  largestFrameCaps,
  BROWSER_DEFAULT_PROFILE_ID,
  BROWSER_DOWNLOADS_KEPT,
  isBrowserProfileId,
  isBrowserZoomLevel,
  presetById,
  browserProfilePartition,
  browserWatchNotice,
  resolveViewport,
  viewportFor,
  type BrowserActionEvent,
  type BrowserAgentUse,
  type BrowserAnnotateOp,
  type BrowserAnnotationState,
  type BrowserAnnotationTool,
  type BrowserAppearance,
  type BrowserBasicAuthAnswer,
  type BrowserCloseResult,
  type BrowserFrameCaps,
  type BrowserFrameHeader,
  type BrowserDetachReason,
  type BrowserInteractOp,
  type BrowserInteractResult,
  type BrowserNavigateOp,
  type BrowserOpenRequest,
  type BrowserPage,
  type BrowserProblem,
  type BrowserRecordingState,
  type BrowserSnapshot,
  type BrowserSnapshotOptions,
  type BrowserSurfaceReport,
  type BrowserViewport,
  type BrowserViewportRequest,
} from '@solus/contracts/browser-types'
import { createLogger } from '../logger'
import { writeAssetFile } from '../data/assets/assets'
import { attachmentsRoot, uploadFolderName } from '../data/assets/attachment-store'
import { annotationOpExpression, annotationSyncExpression } from './annotation-script'
import { recordingOverlayExpression } from './recording-overlay-script'
import { runBrowserAction, type BrowserAction } from './browser-locator-actions'
import {
  guardedExpression,
  settleExpression,
} from './page-script'
import { pageFavicon } from './page-favicon'
import { readSnapshot } from './read-snapshot'
import { visibleFrameHasText } from './frame-text'
import type { SnapshotDestination } from './snapshot-budget'
import { emitBrowserCapture, emitBrowserLoad, type BrowserCaptureSpanInput } from './browser-emitter'
import {
  browserHeadlessHost,
  browserProfileHost,
  browserWebviewHost,
  type BrowserDialog,
  type BrowserDialogAnswer,
  type BrowserDialogState,
  type BrowserEmulation,
  type BrowserGuestEvents,
  type BrowserHeadlessHost,
  type BrowserOpenedLink,
  type BrowserPopup,
  type BrowserScreencastOptions,
  type BrowserSurfaceDriver,
  browserUrlForLog,
} from './surface-driver'
import { assertCurrentAction, availableControl, runAgentAction } from './page-control'
import { invalidateRefs } from './snapshot-refs'
import type { BrowserFrameChannel } from './browser-frame-channel'
import { answerSelectMenuExpression, probeSelectMenuExpression, selectMenuProbeSchema } from './select-menu'

const log = createLogger('browser', 'browser-registry.ts')

const LIVENESS_INTERVAL_MS = 3000

const NO_SURFACE: BrowserProblem = {
  kind: 'no-surface',
  message: 'Waiting for a browser pane to render this page.',
}

const FIRST_POLL_MS = 16
const MAX_POLL_MS = 200
const DEFAULT_WAIT_TIMEOUT_MS = 5000

const ACTION_TIMELINE_LIMIT = 50
const SETTLE_QUIET_MS = 500
const SETTLE_TIMEOUT_MS = 3000

export const AGENT_USE_GRACE_MS = 45_000

export const BROWSER_PAGES_PER_SESSION = 8
export const BROWSER_PAGES_PER_HOST = 32

interface PageRecord {
  page: BrowserPage
  actionTimeline: BrowserActionEvent[]
  driver: BrowserSurfaceDriver | null
  selectMenu?: { id: string; clientId: string }
  streamDeferredForAuth?: boolean
  controllerId?: string
  revokeRefs?: boolean
  driverQueue: Promise<void>
  onActionDialog?: () => void
  pendingScroll?: {
    clientId: string
    op: Extract<BrowserInteractOp, { kind: 'scrollAt' }>
    result: Promise<BrowserInteractResult>
  }
  closing: boolean
  livenessTimer: NodeJS.Timeout | null
  loadStartedAt: number | null
}

export const RECORDER_WATCHER_ID = 'solus:recorder'

export interface BrowserRecordingSink {
  frame(jpeg: Uint8Array): void
  pageClosing(): void
}

export interface BrowserEventSink {
  visit?(page: BrowserPage, collection: 'history' | 'closed', readFavicon?: () => Promise<string | undefined>): void
  libraryChanged?(ownerKey: string): void
  pageChanged(page: BrowserPage): void
  pageClosed(browserPageId: string): void
  audienceChanged(pages: readonly BrowserPage[], hideFrom: (browserPageId: string, clientId: string) => Promise<void>): Promise<void>
  surfaceRequested(page: Pick<BrowserPage, 'browserPageId' | 'ownerKey'>, sessionId: string | undefined): void
}

export class BrowserRegistry {
  private records = new Map<string, PageRecord>()
  private frameWatchers = new Map<string, Map<string, number>>()
  private frameCaps = new Map<string, Map<string, BrowserFrameCaps>>()
  private streamStarts = new Map<string, Promise<void>>()
  private frameSeq = new Map<string, number>()
  private latestFrames = new Map<string, { header: BrowserFrameHeader; data: Uint8Array }>()
  private agentUseTimers = new Map<string, NodeJS.Timeout>()
  private recorders = new Map<string, BrowserRecordingSink>()

  constructor(
    private readonly events: BrowserEventSink,
    private readonly frames: BrowserFrameChannel | null = null,
    private readonly checkouts?: CheckoutService,
  ) {}

  list(): BrowserPage[] {
    return [...this.records.values()].map((record) => this.projectPage(record.page))
  }

  async listFor(principal: Principal, clientId?: string): Promise<BrowserPage[]> {
    return (await visibleBrowserPages(principal, this.list())).map((page) => pageForViewer(principal, page, this.controls(page.browserPageId, clientId)))
  }

  get(browserPageId: string): BrowserPage | null {
    const page = this.records.get(browserPageId)?.page
    return page ? this.projectPage(page) : null
  }

  private projectPage(page: BrowserPage): BrowserPage {
    const cwd = page.target.kind === 'url' ? page.target.worktreePath : undefined
    return browserPageForCheckout(page, cwd ? this.checkouts?.get(cwd) : undefined)
  }

  open(
    request: BrowserOpenRequest,
    ownerKey: string | null,
    requestingSessionId?: string,
    link?: { source: BrowserPage; isBackground: boolean },
  ): BrowserPage {
    const preset = request.presetId ? presetById(request.presetId) : undefined
    if (request.presetId && !preset) throw new Error(`Unknown device preset: ${request.presetId}`)
    const profileId = request.profileId ?? BROWSER_DEFAULT_PROFILE_ID
    if (!isBrowserProfileId(profileId)) throw new Error(`Not a browser profile id: ${profileId}`)
    this.assertPageRoom(requestingSessionId)
    const page: BrowserPage = {
      browserPageId: `browser_${randomUUID()}`,
      target: request.target,
      url: request.target.kind === 'url' ? request.target.url : '',
      title: '',
      viewport: preset ? viewportFor(preset, request.orientation ?? 'portrait') : defaultViewport(),
      appearance: request.appearance ?? 'system',
      profileId,
      ownerKey,
      hostKind: 'none',
      loadState: 'idle',
      canGoBack: false,
      canGoForward: false,
      devToolsOpen: false,
      annotationTool: null,
      label: request.label ?? labelFor(request),
      automaticLabel: request.label == null,
      createdAt: Date.now(),
    }
    this.applyPrivacy(page, request, link?.source, requestingSessionId)
    if (!page.temporaryId) page.control = availableControl(page)
    if (link) {
      page.viewport = { ...link.source.viewport }
      if (link.source.zoomFactor) page.zoomFactor = link.source.zoomFactor
      page.linkSource = { browserPageId: link.source.browserPageId, isBackground: link.isBackground }
    }
    if (!browserHeadlessHost()) page.problem = { ...NO_SURFACE }
    this.records.set(page.browserPageId, {
      page,
      actionTimeline: [],
      driver: null,
      driverQueue: Promise.resolve(),
      closing: false,
      livenessTimer: null,
      loadStartedAt: null,
    })
    if (request.target.kind === 'url' && request.target.worktreePath && this.checkouts) {
      void this.checkouts.refresh(request.target.worktreePath).catch((error) => {
        log.warn('browser_checkout_refresh_failed', { error: String(error) })
      })
    }
    this.events.pageChanged(this.projectPage(page))
    if (request.requestSurface) this.events.surfaceRequested(page, requestingSessionId)
    log.info('browser_page_opened', {
      browserPageId: page.browserPageId,
      targetKind: page.target.kind,
      profileId: page.profileId,
    })
    return page
  }

  private applyPrivacy(page: BrowserPage, request: BrowserOpenRequest, source?: BrowserPage, requestingSessionId?: string): void {
    if (source?.temporaryId) page.temporaryId = source.temporaryId
    else if (request.temporary) page.temporaryId = randomUUID()
    if (requestingSessionId && !page.temporaryId) page.openedBySessionId = requestingSessionId
  }

  private assertPageRoom(sessionId: string | undefined): void {
    if (this.records.size >= BROWSER_PAGES_PER_HOST) {
      throw new Error(`This host has ${BROWSER_PAGES_PER_HOST} browser pages open, the most it allows. Close a page with browser_navigate action "close", then open again.`)
    }
    if (!sessionId) return
    let opened = 0
    for (const record of this.records.values()) if (record.page.openedBySessionId === sessionId && !record.page.openerPageId) opened++
    if (opened >= BROWSER_PAGES_PER_SESSION) {
      throw new Error(`This session has ${BROWSER_PAGES_PER_SESSION} browser pages open, the most one session may open. Close one you no longer need with browser_navigate action "close", or navigate an open page with browser_navigate.`)
    }
  }

  async close(browserPageId: string, options: { force?: boolean } = {}): Promise<BrowserCloseResult> {
    const record = this.records.get(browserPageId)
    if (!record || record.closing) return { closed: true }
    const use = record.page.agentUse
    if (use && !options.force && this.isInAgentUse(use)) {
      return { closed: false, reason: 'agent-use', agentUse: { ...use } }
    }
    record.closing = true
    this.events.visit?.(record.page, 'closed')
    this.stopLiveness(record)
    this.stopAgentUseExpiry(browserPageId)
    this.recorders.get(browserPageId)?.pageClosing()
    this.frameWatchers.delete(browserPageId)
    this.frameCaps.delete(browserPageId)
    this.streamStarts.delete(browserPageId)
    this.frameSeq.delete(browserPageId)
    this.latestFrames.delete(browserPageId)
    await this.queueDriver(record, async () => {
      await record.driver?.dispose().catch(() => {})
      record.driver = null
    })
    if (this.records.get(browserPageId) !== record) return { closed: true }
    this.records.delete(browserPageId)
    this.events.pageClosed(browserPageId)
    if (record.page.temporaryId) {
      const partition = this.partitionOf(record.page)
      if (!this.pagesOnPartition(partition).length) {
        await browserProfileHost()?.discardTemporary?.(partition).catch(() => log.warn('browser_temporary_cleanup_failed'))
      }
    }
    log.info('browser_page_closed', { browserPageId, forced: options.force === true })
    for (const popup of this.records.values()) {
      if (popup.page.openerPageId === browserPageId) void this.close(popup.page.browserPageId, { force: true })
    }
    return { closed: true }
  }

  beginAgentAction(browserPageId: string, action: string, signal: AbortSignal) {
    const { actionTimeline } = this.require(browserPageId)
    const event: BrowserActionEvent = { action, status: 'running', startedAt: Date.now() }
    actionTimeline.push(event)
    if (actionTimeline.length > ACTION_TIMELINE_LIMIT) actionTimeline.shift()

    const interrupt = () => finish('interrupted')
    function finish(status: Exclude<BrowserActionEvent['status'], 'running'>) {
      if (event.status !== 'running') return
      signal.removeEventListener('abort', interrupt)
      event.status = status
      event.completedAt = Date.now()
      if (status === 'failed') event.error = 'Browser action failed.'
    }
    if (signal.aborted) interrupt()
    else signal.addEventListener('abort', interrupt, { once: true })
    return finish
  }

  controls(browserPageId: string, clientId?: string): boolean {
    return !!clientId && this.records.get(browserPageId)?.controllerId === clientId
  }

  assertViewerControl(browserPageId: string, clientId: string, closing = false): void {
    const record = this.require(browserPageId)
    if (record.page.control?.controller === 'changing') throw new Error('Browser control is changing.')
    if (record.controllerId && record.controllerId !== clientId) throw new Error('Another viewer controls this page.')
    if (!closing && record.page.control?.controller === 'agent') throw new Error('Take control of this page first.')
  }

  agentAction<T>(browserPageId: string, sessionId: string | undefined, run: () => T): T {
    return runAgentAction(this.require(browserPageId).page, sessionId, run)
  }

  async setControl(browserPageId: string, clientId: string, action: 'take' | 'release', generation: number): Promise<void> {
    const record = this.require(browserPageId)
    const { control } = record.page
    if (!control || control.generation !== generation || control.controller === 'changing') {
      throw new Error('Browser control changed. Check the page and try again.')
    }
    if (action === 'take') {
      if (record.controllerId) throw new Error('Another viewer controls this page.')
      await this.changeControl(record, clientId)
    } else {
      if (record.controllerId !== clientId) throw new Error('Only the controlling viewer can release this page.')
      await this.changeControl(record, undefined)
    }
  }

  private async changeControl(record: PageRecord, clientId: string | undefined): Promise<void> {
    const { page } = record
    if (!page.control) throw new Error('This is a private tab.')
    const pending = { generation: page.control.generation + 1, controller: 'changing' } as const
    record.controllerId = clientId
    record.driver?.dialogs().cancelPending?.()
    page.control = pending
    this.publish(record)
    await this.queueDriver(record, async () => {
      this.invalidateSelectMenu(record)
      if (page.annotationTool) {
        page.annotationTool = null
        await record.driver?.evaluate(annotationSyncExpression(null)).catch(() => {})
      }
      record.revokeRefs = !!record.driver
      if (!page.devToolsOpen) await this.revokeRefs(record).catch(() => {
        log.warn('browser_ref_revocation_deferred', { browserPageId: page.browserPageId })
      })
      if (record.closing || page.control !== pending) return
      page.control = clientId
        ? { generation: pending.generation + 1, controller: 'another-viewer' }
        : availableControl(page)
      this.publish(record)
    })
  }

  private async revokeRefs(record: PageRecord): Promise<void> {
    if (record.driver && record.revokeRefs) invalidateRefs(await record.driver.automationPage())
    record.revokeRefs = false
  }

  beginAgentUse(browserPageId: string, verb: string, sessionId?: string): () => void {
    const record = this.records.get(browserPageId)
    if (!record || record.closing) return () => {}
    if (record.page.openedBySessionId && record.page.openedBySessionId !== sessionId) return () => {}
    const use = this.touchAgentUse(record, verb, sessionId)
    use.running += 1
    this.stopAgentUseExpiry(browserPageId)
    let released = false
    return () => {
      if (released) return
      released = true
      const current = this.records.get(browserPageId)
      const active = current?.page.agentUse
      if (!current || !active) return
      active.running = Math.max(0, active.running - 1)
      active.at = Date.now()
      if (active.running === 0) this.scheduleAgentUseExpiry(current)
    }
  }

  noteAgentUse(browserPageId: string, verb: string, sessionId?: string): void {
    const record = this.records.get(browserPageId)
    if (!record || record.closing) return
    this.touchAgentUse(record, verb, sessionId)
    this.scheduleAgentUseExpiry(record)
  }

  private touchAgentUse(record: PageRecord, verb: string, sessionId: string | undefined): BrowserAgentUse {
    const existing = record.page.agentUse
    const use = existing ?? { running: 0, verb, at: 0 }
    use.verb = verb
    use.at = Date.now()
    if (sessionId) use.sessionId = sessionId
    record.page.agentUse = use
    if (!existing) this.publish(record)
    return use
  }

  private isInAgentUse(use: BrowserAgentUse): boolean {
    return use.running > 0 || Date.now() - use.at < AGENT_USE_GRACE_MS
  }

  private scheduleAgentUseExpiry(record: PageRecord): void {
    const { browserPageId } = record.page
    this.stopAgentUseExpiry(browserPageId)
    const timer = setTimeout(() => {
      this.agentUseTimers.delete(browserPageId)
      const current = this.records.get(browserPageId)
      if (!current || current.closing) return
      if (!current.page.agentUse || current.page.agentUse.running > 0) return
      delete current.page.agentUse
      this.publish(current)
    }, AGENT_USE_GRACE_MS)
    timer.unref?.()
    this.agentUseTimers.set(browserPageId, timer)
  }

  private stopAgentUseExpiry(browserPageId: string): void {
    const timer = this.agentUseTimers.get(browserPageId)
    if (!timer) return
    clearTimeout(timer)
    this.agentUseTimers.delete(browserPageId)
  }

  async attachSurface(browserPageId: string, webContentsId: number): Promise<void> {
    const record = this.require(browserPageId)
    const host = browserWebviewHost()
    if (!host) throw new Error('This host cannot render a browser surface.')
    await this.queueDriver(record, async () => {
      await record.driver?.dispose().catch(() => {})
      record.driver = null
      this.invalidateSelectMenu(record)
      forgetGuestRequests(record.page)
      try {
        record.driver = await host.attach(webContentsId)
        this.watchGuest(record, record.driver)
        record.page.hostKind = record.driver.kind
        delete record.page.problem
        await this.applyEmulation(record)
        await this.startStreamingOnCurrentDriver(record)
        this.startInitialLoad(record)
      } catch (error) {
        await record.driver?.dispose().catch(() => {})
        record.driver = null
        record.page.hostKind = 'none'
        record.page.problem = {
          kind: 'load-failed',
          message: error instanceof Error ? error.message : 'The browser surface could not be prepared.',
        }
        this.publish(record)
        log.warn('browser_surface_attach_failed', { browserPageId, message: record.page.problem.message })
        throw error
      }
      this.publish(record)
    })
  }

  async detachSurface(browserPageId: string, reason: BrowserDetachReason = 'released'): Promise<void> {
    const record = this.records.get(browserPageId)
    if (!record || record.closing) return
    await this.queueDriver(record, async () => {
      await record.driver?.dispose().catch(() => {})
      record.driver = null
      this.invalidateSelectMenu(record)
      forgetGuestRequests(record.page)
      record.page.hostKind = 'none'
      record.page.loadState = 'idle'
      if (reason === 'crashed') {
        record.page.problem = {
          kind: 'surface-crashed',
          message: 'The browser page stopped responding and could not be restarted.',
        }
      } else if (browserHeadlessHost()) {
        delete record.page.problem
      } else {
        record.page.problem = { ...NO_SURFACE }
      }
      this.stopLiveness(record)
      this.publish(record)
      if (reason === 'crashed') {
        log.warn('browser_surface_crashed', { browserPageId })
        return
      }
      this.resumeStreamingIfWatched(record)
    })
  }

  reportSurface(browserPageId: string, report: BrowserSurfaceReport): void {
    const record = this.records.get(browserPageId)
    if (!record) return
    const { page } = record
    if (report.url === BROWSER_BLANK_URL) return
    const changed = !!report.url && report.url !== page.url
    if (changed) this.invalidateSelectMenu(record)
    const ready = report.loadState === 'ready' && page.loadState !== 'ready'
    if (page.recording && ready) this.showRecordingOverlay(record, true)
    page.url = report.url || page.url
    page.title = report.title
    if (ready && record.loadStartedAt) {
      log.info('browser_page_load', {
        browserPageId: page.browserPageId,
        stage: 'ready',
        ms: Date.now() - record.loadStartedAt,
      })
      emitBrowserLoad({ page, startedAt: record.loadStartedAt, endedAt: Date.now() })
      record.loadStartedAt = null
    }
    page.loadState = report.loadState
    if (ready || changed) {
      const address = page.url
      this.events.visit?.(page, 'history', async () => {
        // The first navigation can report before the headless driver is attached.
        if (!record.driver) await record.driverQueue
        if (record.driver && !record.closing && page.url === address) return pageFavicon(record.driver, address)
      })
    }
    page.canGoBack = report.canGoBack
    page.canGoForward = report.canGoForward
    this.updateLoadProblem(record, report)
    this.publish(record)
    if (report.loadState === 'ready' && record.streamDeferredForAuth && !page.basicAuthChallenge) {
      void this.queueDriver(record, async () => {
        if (record.streamDeferredForAuth) await this.startStreamingOnCurrentDriver(record)
      }).catch(() => {})
    }
  }

  private updateLoadProblem(record: PageRecord, report: BrowserSurfaceReport): void {
    const { page } = record
    if (report.loadState === 'failed') {
      page.problem = {
        kind: 'target-unreachable',
        message: report.failure ?? 'The dev server is not answering on this port.',
      }
      if (record.loadStartedAt) {
        emitBrowserLoad({
          page,
          startedAt: record.loadStartedAt,
          endedAt: Date.now(),
          problem: page.problem.message,
        })
        record.loadStartedAt = null
      }
      this.startLiveness(record)
    } else if (page.problem?.kind !== 'no-surface') {
      delete page.problem
      this.stopLiveness(record)
    }
  }

  async navigate(browserPageId: string, op: BrowserNavigateOp): Promise<void> {
    const record = this.require(browserPageId)
    await this.withDriver(record, async (driver) => {
      this.invalidateSelectMenu(record)
      if (op.kind === 'goto') record.page.url = op.url
      record.page.loadState = 'loading'
      this.publish(record)
      await driver.navigate(op)
    })
  }

  async setViewport(browserPageId: string, request: BrowserViewportRequest): Promise<void> {
    const record = this.require(browserPageId)
    const next = resolveViewport(request)
    await this.queueAction(record, async () => {
      if (sameViewport(record.page.viewport, next)) return
      record.page.viewport = next
      this.publish(record)
      if (record.driver) {
        await this.applyEmulation(record)
        await this.startStreamingOnCurrentDriver(record)
      }
    })
  }

  async setZoom(browserPageId: string, zoomFactor: number): Promise<void> {
    if (!isBrowserZoomLevel(zoomFactor)) throw new Error(`${zoomFactor} is not a browser zoom level.`)
    const record = this.require(browserPageId)
    await this.queueAction(record, async () => {
      if ((record.page.zoomFactor ?? 1) === zoomFactor) return
      if (zoomFactor === 1) delete record.page.zoomFactor
      else record.page.zoomFactor = zoomFactor
      this.publish(record)
      if (record.driver) await this.applyEmulation(record)
    })
  }

  async setAppearance(browserPageId: string, appearance: BrowserAppearance): Promise<void> {
    const record = this.require(browserPageId)
    await this.queueAction(record, async () => {
      record.page.appearance = appearance
      this.publish(record)
      if (record.driver) await this.applyEmulation(record)
    })
  }

  async snapshot(
    browserPageId: string, options: BrowserSnapshotOptions = {}, destination: SnapshotDestination = 'rpc',
  ): Promise<BrowserSnapshot> {
    const record = this.require(browserPageId)
    const stage = stageTimer(browserPageId)
    const startedAt = Date.now()

    return this.withDriver(record, async (driver) => {
      stage('hosted', record.page.hostKind)
      if (record.page.basicAuthChallenge) throw new Error('The page is waiting for Browser sign-in.')
      const snapshot = await readSnapshot(record.page, driver, options, stage, destination)
      snapshot.actionTimeline = record.actionTimeline.map(event => ({ ...event }))
      const capture: BrowserCaptureSpanInput = {
        page: record.page,
        startedAt,
        endedAt: Date.now(),
        elementCount: snapshot.elements.length,
        consoleErrorCount: snapshot.console.filter((entry) => entry.level === 'error').length,
      }
      if (snapshot.vitals) capture.vitals = snapshot.vitals
      emitBrowserCapture(capture)
      return snapshot
    })
  }

  async settle(browserPageId: string): Promise<BrowserSettleResult> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) => {
      const read = async () => parseJson(settleSchema, await driver.evaluate(settleExpression(SETTLE_QUIET_MS, SETTLE_TIMEOUT_MS)))
      const settled = await read().catch(() => null) ?? await read().catch(() => null)
      return settled ?? { settled: false, waitedMs: 0, loading: true, url: record.page.url, title: record.page.title, visibleText: '' }
    })
  }

  async capture(browserPageId: string): Promise<{ screenshot: string; page: BrowserPage }> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) => ({
      screenshot: await driver.captureScreenshot(),
      page: record.page,
    }))
  }

  async openDevTools(browserPageId: string): Promise<void> {
    const record = this.require(browserPageId)
    await this.withDriver(record, async (driver) => {
      this.invalidateSelectMenu(record)
      await driver.openDevTools(() => {
        record.page.devToolsOpen = false
        this.publish(record)
        void this.queueDriver(record, async () => {
          await this.applyEmulation(record)
          await this.startStreamingOnCurrentDriver(record)
        })
          .catch((error) => {
            log.warn('browser_devtools_restore_failed', {
              browserPageId,
              message: error instanceof Error ? error.message : String(error),
            })
          })
      })
      record.page.devToolsOpen = true
      this.publish(record)
      log.info('browser_devtools_opened', { browserPageId })
    })
  }

  async setAnnotationTool(browserPageId: string, tool: BrowserAnnotationTool | null): Promise<BrowserAnnotationState> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) => {
      const state = await this.readAnnotations(driver, browserPageId, annotationSyncExpression(tool))
      if (tool) this.invalidateSelectMenu(record)
      record.page.annotationTool = tool
      this.publish(record)
      return state
    })
  }

  async annotationState(browserPageId: string): Promise<BrowserAnnotationState> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) => this.readAnnotations(
        driver,
        browserPageId,
        annotationSyncExpression(record.page.annotationTool),
      ))
  }

  async annotate(browserPageId: string, op: BrowserAnnotateOp): Promise<BrowserAnnotationState> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) =>
      this.readAnnotations(driver, browserPageId, annotationOpExpression(op)))
  }

  private async readAnnotations(
    driver: BrowserSurfaceDriver,
    browserPageId: string,
    expression: string,
  ): Promise<BrowserAnnotationState> {
    const parsed = parseJson(annotationStateSchema, await driver.evaluate(expression))
    return { browserPageId, annotations: parsed?.annotations ?? [] }
  }

  async fillLogin(browserPageId: string, origin: string, account: string, password: string, signup: boolean): Promise<string> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async driver => {
      if (record.page.temporaryId || !driver.fillLogin) throw new Error('Password fill is unavailable on this tab.')
      if (record.page.devToolsOpen || record.page.recording) throw new Error('Close DevTools and stop recording before filling a password.')
      return driver.fillLogin(origin, account, password, signup)
    })
  }

  async interact(browserPageId: string, op: BrowserInteractOp, clientId?: string): Promise<BrowserInteractResult> {
    const record = this.require(browserPageId)
    if (op.kind === 'waitFor') {
      const { control } = record.page
      const { expression, frames } = op
      const passed = (result: BrowserInteractResult) =>
        result.ok && result.value && result.value !== 'null' && result.value !== 'false'
      const deadline = Date.now() + (op.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
      for (let pollMs = FIRST_POLL_MS; ; pollMs = Math.min(pollMs * 2, MAX_POLL_MS)) {
        assertCurrentAction(record.page, control)
        const result = await this.withDriver(record, driver => runGuarded(driver, expression))
        if (passed(result)) return result
        // Search outside the queue, so a slow frame does not hold up input to the page.
        if (frames && record.driver && await visibleFrameHasText(record.driver, frames.text, deadline - Date.now())) {
          assertCurrentAction(record.page, control)
          const rest = await this.withDriver(record, driver => runGuarded(driver, frames.expression))
          if (passed(rest)) return rest
        }
        if (Date.now() >= deadline) {
          return { ok: false, message: `Timed out waiting for: ${op.expression}` }
        }
        await delay(Math.min(pollMs, deadline - Date.now()))
      }
    }

    if (clientId && op.kind === 'scrollAt') {
      const pending = record.pendingScroll
      if (pending?.clientId === clientId && pending.op.x === op.x && pending.op.y === op.y
        && Math.sign(pending.op.deltaY) === Math.sign(op.deltaY)) {
        pending.op.deltaY += op.deltaY
        return pending.result
      }
      op = { ...op }
    }
    const interaction = this.queueAction(record, async () => {
      if (record.pendingScroll?.op === op) delete record.pendingScroll
      const driver = await this.ensureDriver(record)
      const dialogBefore = driver.dialogs().last?.sequence
      const pagesBefore = new Set(this.records.keys())
      try {
        if (op.kind !== 'answerSelectMenu' && op.kind !== 'evaluate') {
          this.invalidateSelectMenu(record)
        }
        const result = op.kind === 'answerSelectMenu'
          ? await this.answerStreamedSelect(record, driver, op, clientId)
          : await this.interactWith(driver, record, op, clientId)
        return this.withLinkNote(withDialogNote(result, driver.dialogs(), dialogBefore), browserPageId, pagesBefore)
      } catch (error) {
        throw withOpenDialog(error, driver.dialogs())
      }
    })
    if (clientId && op.kind === 'scrollAt') record.pendingScroll = { clientId, op, result: interaction }
    return interaction
  }

  private withLinkNote(result: BrowserInteractResult, browserPageId: string, pagesBefore: ReadonlySet<string>): BrowserInteractResult {
    const opened = [...this.records.values()].find(({ page }) =>
      page.linkSource?.browserPageId === browserPageId && !pagesBefore.has(page.browserPageId))
    if (!opened) return result
    const note = `A link opened in a new page: ${opened.page.browserPageId} (${opened.page.url}). Drive that page to continue there.`
    return { ...result, message: result.message ? `${result.message} ${note}` : note }
  }

  private invalidateSelectMenu(record: PageRecord): void {
    delete record.selectMenu
    if (!record.page.selectMenuId) return
    delete record.page.selectMenuId
    this.publish(record)
  }

  private async answerStreamedSelect(
    record: PageRecord,
    driver: BrowserSurfaceDriver,
    { id, index }: Extract<BrowserInteractOp, { kind: 'answerSelectMenu' }>,
    clientId: string | undefined,
  ): Promise<BrowserInteractResult> {
    const menu = record.selectMenu
    if (!menu || record.closing || menu.clientId !== clientId || record.page.selectMenuId !== id || menu.id !== id ||
        (index !== null && (!Number.isSafeInteger(index) || index < 0))) return { ok: false }
    this.invalidateSelectMenu(record)
    return { ok: await driver.evaluate(answerSelectMenuExpression(id, index)) === 'true' }
  }

  private async clickStreamed(
    record: PageRecord,
    driver: BrowserSurfaceDriver,
    op: Extract<BrowserInteractOp, { kind: 'clickAt' }>,
    clientId: string | undefined,
  ): Promise<BrowserInteractResult> {
    const { x, y } = op
    if (op.selectMenu !== true || !clientId || record.page.annotationTool || driver.dialogs().open) {
      await driver.clickAt(x, y)
      return { ok: true }
    }
    if (record.closing || !this.frameWatchers.get(record.page.browserPageId)?.has(clientId)) return { ok: false }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false }
    const menu = { id: randomUUID(), clientId }
    record.selectMenu = menu
    let offered = false
    try {
      const raw = await driver.evaluate(probeSelectMenuExpression(menu.id, x, y))
      if (record.selectMenu !== menu || record.closing) return { ok: false }
      if (raw === 'null') {
        await driver.clickAt(x, y)
        return { ok: true }
      }
      const probe = parseJson(selectMenuProbeSchema, raw)
      if (!probe) return { ok: raw === 'false' }
      offered = true
      record.page.selectMenuId = menu.id
      this.publish(record)
      return { ok: true, selectMenu: { ...probe, id: menu.id } }
    } finally {
      if (!offered && record.selectMenu === menu) this.invalidateSelectMenu(record)
    }
  }

  async setInputFiles(browserPageId: string, ref: string | undefined, paths: string[], timeoutMs?: number): Promise<void> {
    const record = this.require(browserPageId)
    if (ref === undefined) {
      const chooser = record.page.fileChooser
      if (!chooser) throw new Error('This page is not asking for files now.')
      if (!chooser.multiple && paths.length > 1) throw new Error('This file picker accepts only one file.')
      return this.queueAction(record, async () => {
        if (record.page.fileChooser !== chooser || !await record.driver?.answerFileChooser(paths.length ? paths : null)) {
          throw new Error('The file picker changed. Check browser_status before trying again.')
        }
      })
    }
    await this.withDriver(record, async (driver) => {
      const result = await this.performAction(record, driver, { kind: 'upload', ref, paths, timeoutMs })
      if (!result.ok) throw new Error(result.message)
    })
  }

  async answerBasicAuth(browserPageId: string, answer: BrowserBasicAuthAnswer): Promise<boolean> {
    const record = this.records.get(browserPageId)
    if (!record || record.closing) return false
    return await record.driver?.answerBasicAuth?.(answer) ?? false
  }

  async answerDialog(browserPageId: string, answer: BrowserDialogAnswer): Promise<BrowserDialog | null> {
    const record = this.require(browserPageId)
    if (record.driver) return record.driver.answerDialog(answer)
    return this.withDriver(record, driver => driver.answerDialog(answer))
  }

  openDialog(browserPageId: string): BrowserDialog | null {
    return this.records.get(browserPageId)?.driver?.dialogs().open ?? null
  }

  async answerFileChooser(browserPageId: string, hostPaths: string[] | null): Promise<void> {
    const record = this.require(browserPageId)
    const paths = hostPaths?.map((path) => browserUploadPath(browserPageId, path)) ?? null
    const answered = await record.driver?.answerFileChooser(paths)
    if (!answered) throw new Error('This page is not asking for files now.')
  }

  private openLink(record: PageRecord, { url, isBackground }: BrowserOpenedLink): void {
    const source = record.page
    if (source.target.kind !== 'url') return
    try {
      this.open(
        { target: { ...source.target, url }, appearance: source.appearance, profileId: source.profileId },
        source.ownerKey,
        source.openedBySessionId,
        { source, isBackground },
      )
    } catch (error) {
      log.warn('browser_link_page_refused', { browserPageId: source.browserPageId, message: String(error) })
      void this.navigate(source.browserPageId, { kind: 'goto', url }).catch(() => {})
    }
  }

  private openPopup(opener: PageRecord, popup: BrowserPopup): void {
    try {
      this.assertPageRoom(undefined)
    } catch (error) {
      log.warn('browser_popup_refused', { openerPageId: opener.page.browserPageId, message: String(error) })
      void popup.driver.dispose().catch(() => {})
      return
    }
    const { page: openerPage } = opener
    const page: BrowserPage = {
      browserPageId: `browser_${randomUUID()}`,
      target: openerPage.target,
      url: '',
      title: '',
      viewport: { ...openerPage.viewport },
      appearance: openerPage.appearance,
      profileId: openerPage.profileId,
      ownerKey: openerPage.ownerKey,
      temporaryId: openerPage.temporaryId,
      hostKind: popup.driver.kind,
      loadState: 'loading',
      canGoBack: false,
      canGoForward: false,
      devToolsOpen: false,
      annotationTool: null,
      openerPageId: openerPage.browserPageId,
      label: 'Popup',
      automaticLabel: false,
      createdAt: Date.now(),
    }
    if (openerPage.zoomFactor) page.zoomFactor = openerPage.zoomFactor
    if (openerPage.openedBySessionId) page.openedBySessionId = openerPage.openedBySessionId
    if (!page.temporaryId) page.control = availableControl(page)
    const record: PageRecord = {
      page,
      actionTimeline: [],
      driver: popup.driver,
      driverQueue: Promise.resolve(),
      closing: false,
      livenessTimer: null,
      loadStartedAt: Date.now(),
    }
    this.records.set(page.browserPageId, record)
    this.watchGuest(record, popup.driver)
    void this.queueDriver(record, () => this.applyEmulation(record)).catch(() => {})
    popup.follow({
      report: (report) => { this.reportSurface(page.browserPageId, report) },
      closed: () => { void this.close(page.browserPageId, { force: true }) },
    })
    this.events.pageChanged(this.projectPage(page))
    log.info('browser_popup_opened', { browserPageId: page.browserPageId, openerPageId: openerPage.browserPageId })
  }

  private watchGuest(record: PageRecord, driver: BrowserSurfaceDriver): void {
    const current = () => record.driver === driver && !record.closing
    const events: BrowserGuestEvents = {
      dialog: (open) => {
        if (!current()) return
        record.page.dialog = open
        if (open) {
          record.onActionDialog?.()
          this.invalidateSelectMenu(record)
        }
        this.publish(record)
      },
      basicAuthChallenge: (open) => {
        if (!current()) return
        record.page.basicAuthChallenge = open
        if (open) this.invalidateSelectMenu(record)
        this.publish(record)
      },
      fileChooser: (open) => {
        if (!current()) return
        record.page.fileChooser = open
        if (open) this.invalidateSelectMenu(record)
        this.publish(record)
      },
      selectMenuInvalidated: () => {
        if (current()) this.invalidateSelectMenu(record)
      },
      popup: (popup) => {
        if (current()) this.openPopup(record, popup)
        else void popup.driver.dispose().catch(() => {})
      },
      linkOpened: (link) => {
        if (current()) this.openLink(record, link)
      },
      downloaded: async (file) => {
        if (!current()) return
        const asset = await writeAssetFile(file.path, assetExtension(file.fileName))
        const downloads = [...(record.page.downloads ?? []), {
          downloadId: randomUUID(),
          fileName: file.fileName,
          assetId: asset.id,
          sizeBytes: asset.size,
          at: Date.now(),
        }]
        record.page.downloads = downloads.slice(-BROWSER_DOWNLOADS_KEPT)
        log.info('browser_download_kept', { browserPageId: record.page.browserPageId, sizeBytes: asset.size })
        this.publish(record)
      },
    }
    driver.watchGuest(events)
  }

  private async interactWith(
    driver: BrowserSurfaceDriver,
    record: PageRecord,
    op: Exclude<BrowserInteractOp, { kind: 'answerSelectMenu' | 'waitFor' }>,
    clientId: string | undefined,
  ): Promise<BrowserInteractResult> {
    if (op.kind === 'evaluate') return runGuarded(driver, op.expression)

    if (op.kind === 'clickAt') return this.clickStreamed(record, driver, op, clientId)
    if (op.kind === 'scrollAt') {
      await driver.scrollAt(op.x, op.y, op.deltaY)
      return { ok: true }
    }
    if (op.kind === 'insertText') {
      await driver.insertText(op.text)
      return { ok: true }
    }

    if (op.kind === 'press' && clientId) {
      await driver.pressKey(op.key)
      return { ok: true }
    }

    return this.performAction(record, driver, op)
  }

  private async performAction(
    record: PageRecord,
    driver: BrowserSurfaceDriver,
    op: BrowserAction,
  ): Promise<BrowserInteractResult> {
    if (driver.dialogs().open) return { ok: false, message: 'Answer the open dialog with browser_act action "dialog" before acting.' }
    const controller = new AbortController()
    const dialog = new Promise<BrowserInteractResult>((resolve) => {
      record.onActionDialog = () => {
        resolve(op.kind === 'click' || op.kind === 'press'
          ? { ok: true }
          : { ok: false, message: 'A dialog interrupted the action. Answer it with browser_act action "dialog" and check the page.' })
        controller.abort()
      }
    })
    try {
      return await Promise.race([runBrowserAction(driver, op, Boolean(record.page.recording), controller.signal), dialog])
    } finally {
      delete record.onActionDialog
    }
  }

  private startInitialLoad(record: PageRecord): void {
    const { page } = record
    if (page.target.kind !== 'url' || !page.url) return
    const driver = record.driver
    if (!driver) return
    page.loadState = 'loading'
    record.loadStartedAt = Date.now()
    this.publish(record)
    log.info('browser_page_load', { browserPageId: page.browserPageId, stage: 'navigating', url: page.temporaryId ? undefined : browserUrlForLog(page.url) })
    void driver.navigate({ kind: 'goto', url: page.url }).catch((error) => {
      log.warn('browser_initial_load_failed', {
        browserPageId: page.browserPageId,
        message: error instanceof Error ? error.message : String(error),
      })
    })
  }

  async subscribeFrames(browserPageId: string, viewer: Principal, clientId: string, caps?: BrowserFrameCaps): Promise<void> {
    const record = this.require(browserPageId)
    if (!await browserPageVisibleTo(viewer, record.page)) throw new Error(`No browser page ${browserPageId}`)
    if (!this.frames) throw new Error('This host cannot stream browser frames.')
    let watchers = this.frameWatchers.get(browserPageId)
    if (!watchers) {
      watchers = new Map()
      this.frameWatchers.set(browserPageId, watchers)
    }
    const wasEmpty = watchers.size === 0
    const before = wasEmpty ? null : this.viewerOptions(record)
    watchers.set(clientId, (watchers.get(clientId) ?? 0) + 1)
    this.storeFrameCaps(browserPageId, clientId, caps)
    if (before && !sameScreencastOptions(before, this.viewerOptions(record))) {
      await this.restartViewerStream(record)
    }
    let startup = this.streamStarts.get(browserPageId)
    if (wasEmpty) {
      startup = this.startStreaming(record)
      this.streamStarts.set(browserPageId, startup)
      void startup.finally(() => {
        if (this.streamStarts.get(browserPageId) === startup) {
          this.streamStarts.delete(browserPageId)
        }
      }).catch(() => {})
    }
    if (!startup) {
      const latest = this.latestFrames.get(browserPageId)
      if (latest) this.frames.publish([clientId], latest.header, latest.data)
      return
    }
    try {
      await startup
    } catch (error) {
      await this.dropWatcher(browserPageId, clientId)
      throw error
    }
  }

  unsubscribeFrames(browserPageId: string, clientId: string): Promise<void> {
    return this.dropWatcher(browserPageId, clientId)
  }

  async setFrameCaps(browserPageId: string, clientId: string, caps: BrowserFrameCaps): Promise<void> {
    const record = this.require(browserPageId)
    if (!this.frameWatchers.get(browserPageId)?.has(clientId)) return
    const before = this.viewerOptions(record)
    this.storeFrameCaps(browserPageId, clientId, caps)
    if (!sameScreencastOptions(before, this.viewerOptions(record))) {
      await this.restartViewerStream(record)
    }
  }

  private storeFrameCaps(browserPageId: string, clientId: string, caps: BrowserFrameCaps | undefined): void {
    let byClient = this.frameCaps.get(browserPageId)
    if (!byClient) {
      byClient = new Map()
      this.frameCaps.set(browserPageId, byClient)
    }
    const parsed = frameCapsSchema.safeParse(caps)
    if (parsed.success) byClient.set(clientId, parsed.data)
    else byClient.delete(clientId)
  }

  private viewerOptions(record: PageRecord): BrowserScreencastOptions {
    const { browserPageId } = record.page
    const clientIds = [...(this.frameWatchers.get(browserPageId)?.keys() ?? [])]
      .filter((id) => id !== RECORDER_WATCHER_ID)
    const byClient = this.frameCaps.get(browserPageId)
    const named = clientIds.flatMap((id) => {
      const caps = byClient?.get(id)
      return caps ? [caps] : []
    })
    const viewer = named.length === clientIds.length ? largestFrameCaps(named) : null
    return screencastOptionsFor(record.page.viewport, viewer)
  }

  private async restartViewerStream(record: PageRecord): Promise<void> {
    if (!record.driver || this.recorders.has(record.page.browserPageId)) return
    await this.startStreaming(record)
  }

  async releaseClientControl(clientId: string): Promise<void> {
    await Promise.all([...this.records.values()].filter(record => !record.closing && record.controllerId === clientId)
      .map(record => this.changeControl(record, undefined)))
  }

  async dropClient(clientId: string): Promise<void> {
    await this.releaseClientControl(clientId)
    await Promise.all([...this.frameWatchers.keys()].map((browserPageId) =>
      this.dropWatcher(browserPageId, clientId, true)))
  }

  private async dropWatcher(browserPageId: string, clientId: string, all = false): Promise<void> {
    const watchers = this.frameWatchers.get(browserPageId)
    const count = watchers?.get(clientId)
    if (!watchers || !count) return
    if (!all && count > 1) {
      watchers.set(clientId, count - 1)
      return
    }
    const record = this.records.get(browserPageId)
    const before = record && watchers.size > 1 ? this.viewerOptions(record) : null
    watchers.delete(clientId)
    if (record?.selectMenu?.clientId === clientId) this.invalidateSelectMenu(record)
    this.frameCaps.get(browserPageId)?.delete(clientId)
    if (watchers.size > 0) {
      if (record && before && !sameScreencastOptions(before, this.viewerOptions(record))) {
        await this.restartViewerStream(record)
      }
      return
    }
    this.frameWatchers.delete(browserPageId)
    this.frameCaps.delete(browserPageId)
    this.latestFrames.delete(browserPageId)
    if (record) {
      await this.queueDriver(record, async () => {
        await record.driver?.stopScreencast().catch(() => {})
      })
    }
  }

  private async startStreaming(record: PageRecord): Promise<void> {
    await this.queueDriver(record, async () => {
      await this.startStreamingOnCurrentDriver(record, await this.ensureDriver(record))
    })
  }

  private async startStreamingOnCurrentDriver(
    record: PageRecord,
    driver = record.driver,
  ): Promise<void> {
    if (!driver || record.closing) return
    const { browserPageId } = record.page
    if (!this.frameWatchers.get(browserPageId)?.size) return
    if (record.page.basicAuthChallenge) {
      record.streamDeferredForAuth = true
      return
    }
    delete record.streamDeferredForAuth
    const options = this.recorders.has(browserPageId)
      ? recordingScreencastOptions(record.page.viewport)
      : this.viewerOptions(record)
    this.latestFrames.delete(browserPageId)
    await driver.startScreencast(options, (frame) => {
      this.recorders.get(browserPageId)?.frame(frame)
      const watchers = this.frameWatchers.get(browserPageId)
      if (!this.frames || !watchers) return
      const clientIds = [...watchers.keys()].filter((id) => id !== RECORDER_WATCHER_ID)
      if (clientIds.length === 0) return
      const seq = (this.frameSeq.get(browserPageId) ?? 0) + 1
      this.frameSeq.set(browserPageId, seq)
      const header = { browserPageId, seq }
      this.latestFrames.set(browserPageId, { header, data: frame })
      this.frames.publish(clientIds, header, frame)
    })
  }

  async attachRecorder(
    browserPageId: string,
    recording: BrowserRecordingState,
    sink: BrowserRecordingSink,
  ): Promise<void> {
    const record = this.require(browserPageId)
    this.recorders.set(browserPageId, sink)
    record.page.recording = recording
    let watchers = this.frameWatchers.get(browserPageId)
    if (!watchers) {
      watchers = new Map()
      this.frameWatchers.set(browserPageId, watchers)
    }
    watchers.set(RECORDER_WATCHER_ID, 1)
    this.publish(record)
    try {
      await this.startStreaming(record)
    } catch (error) {
      await this.detachRecorder(browserPageId)
      throw error
    }
    this.showRecordingOverlay(record, true)
  }

  async detachRecorder(browserPageId: string): Promise<void> {
    if (!this.recorders.delete(browserPageId)) return
    const record = this.records.get(browserPageId)
    if (!record) return
    record.page.recording = null
    if (record.closing) return
    this.publish(record)
    this.showRecordingOverlay(record, false)
    await this.dropWatcher(browserPageId, RECORDER_WATCHER_ID)
    this.resumeStreamingIfWatched(record)
  }

  private showRecordingOverlay(record: PageRecord, enabled: boolean): void {
    void this.queueDriver(record, async () => {
      await record.driver?.evaluate(recordingOverlayExpression(enabled))
    }).catch((error) => {
      log.warn('browser_recording_overlay_failed', {
        browserPageId: record.page.browserPageId,
        message: error instanceof Error ? error.message : String(error),
      })
    })
  }

  private resumeStreamingIfWatched(record: PageRecord): void {
    if (!this.frameWatchers.get(record.page.browserPageId)?.size) return
    void this.startStreaming(record).catch((error) => {
      log.warn('browser_stream_resume_failed', {
        browserPageId: record.page.browserPageId,
        message: error instanceof Error ? error.message : String(error),
      })
    })
  }

  partitionOf(page: BrowserPage): string {
    return browserProfilePartition(
      page.target.kind === 'url' ? page.target.projectRoot : undefined,
      page.profileId,
      page.ownerKey,
      page.temporaryId,
    )
  }

  sitePermissions(browserPageId: string, change?: import('@solus/contracts/browser-types').SiteChange) {
    const { page } = this.require(browserPageId)
    if (!/^https?:\/\//i.test(page.url)) return null
    const origin = new URL(page.url).origin
    if (change && change.origin !== origin) throw new Error('The site changed. Check its address first.')
    return browserProfileHost()?.sitePermissions?.(this.partitionOf(page), origin, change) ?? null
  }

  assertAgentAccess(browserPageId: string): void {
    const page = this.records.get(browserPageId)?.page
    if (page?.temporaryId) throw new Error('This is a private tab.')
    if (page?.devToolsOpen) throw new Error('Close DevTools before using this page.')
  }

  async assertDrivableBy(browserPageId: string, personKey: string | null, principal: Principal | undefined): Promise<void> {
    const page = this.records.get(browserPageId)?.page
    const notice = page ? browserWatchNotice(page, personKey) : null
    if (!page || !notice) return
    throw new Error(principal && await browserPageVisibleTo(principal, page) ? notice : `No browser page ${browserPageId}`)
  }

  async sessionAudienceChanged(sessionId: string): Promise<void> {
    await this.events.audienceChanged(
      this.list().filter((page) => page.openedBySessionId === sessionId),
      (browserPageId, clientId) => this.dropWatcher(browserPageId, clientId, true),
    )
  }

  pagesOnPartition(partition: string): BrowserPage[] {
    return this.list().filter((page) => this.partitionOf(page) === partition)
  }

  libraryChanged(ownerKey: string): void {
    this.events.libraryChanged?.(ownerKey)
  }

  async clearProfile(partition: string): Promise<void> {
    const host = browserProfileHost()
    if (!host) throw new Error('This host holds no browser profiles.')
    await host.clearProfile(partition)
    for (const record of this.records.values()) {
      if (this.partitionOf(record.page) !== partition) continue
      await this.queueDriver(record, async () => {
        await record.driver?.navigate({ kind: 'reload' }).catch(() => {})
      })
    }
  }

  async shutdown(): Promise<void> {
    for (const timer of this.agentUseTimers.values()) clearTimeout(timer)
    this.agentUseTimers.clear()
    for (const record of this.records.values()) {
      record.closing = true
      this.stopLiveness(record)
      await this.queueDriver(record, async () => {
        await record.driver?.dispose().catch(() => {})
        record.driver = null
      })
    }
    this.records.clear()
    this.recorders.clear()
    this.frameWatchers.clear()
    this.streamStarts.clear()
    this.frameSeq.clear()
    this.latestFrames.clear()
  }

  private emulationFor(page: BrowserPage): BrowserEmulation {
    const presetId = page.viewport.presetId
    const preset = presetId ? presetById(presetId) : undefined
    const emulation: BrowserEmulation = {
      viewport: page.viewport,
      appearance: page.appearance,
    }
    if (preset?.userAgent) emulation.userAgent = preset.userAgent
    if (page.zoomFactor && page.zoomFactor !== 1) emulation.zoom = page.zoomFactor
    return emulation
  }

  private async applyEmulation(record: PageRecord): Promise<void> {
    await record.driver?.applyEmulation(this.emulationFor(record.page))
  }

  private require(browserPageId: string): PageRecord {
    const record = this.records.get(browserPageId)
    if (!record || record.closing) throw new Error(`No browser page ${browserPageId}`)
    assertCurrentAction(record.page)
    return record
  }

  private queueAction<T>(record: PageRecord, operation: () => Promise<T>): Promise<T> {
    const { control } = record.page
    return this.queueDriver(record, async () => {
      if (record.closing) throw new Error('This page has closed.')
      assertCurrentAction(record.page, control)
      if (record.revokeRefs && !record.controllerId && !record.page.devToolsOpen) {
        await this.revokeRefs(record)
        assertCurrentAction(record.page, control)
      }
      return operation()
    })
  }

  private queueDriver<T>(record: PageRecord, operation: () => Promise<T>): Promise<T> {
    delete record.pendingScroll
    const result = record.driverQueue.catch(() => {}).then(operation)
    record.driverQueue = result.then(() => {}, () => {})
    return result
  }

  private withDriver<T>(
    record: PageRecord,
    operation: (driver: BrowserSurfaceDriver) => Promise<T>,
  ): Promise<T> {
    return this.queueAction(record, async () => operation(await this.ensureDriver(record)))
  }

  private async ensureDriver(record: PageRecord): Promise<BrowserSurfaceDriver> {
    if (record.driver) return record.driver
    const host = browserHeadlessHost()
    if (!host) {
      throw new Error(
        'This browser page has no surface, and this host cannot render one. Open it in a '
        + 'browser pane on the desktop app, or call browser_navigate with action "open" and show: true so a '
        + 'connected client provides one.',
      )
    }
    if (record.page.target.kind !== 'url') {
      throw new Error('Simulators and emulators open in the Devices pane, not a browser page. Use device_open.')
    }
    if (!record.page.url) throw new Error('This browser page has no address to open.')

    return this.openHeadless(host, record)
  }

  private async openHeadless(host: BrowserHeadlessHost, record: PageRecord): Promise<BrowserSurfaceDriver> {
    const { page } = record
    page.loadState = 'loading'
    this.publish(record)

    let driver: BrowserSurfaceDriver | undefined
    try {
      driver = await host.open({
        url: page.url,
        partition: this.partitionOf(page),
        emulation: this.emulationFor(page),
        report: (report) => { this.reportSurface(page.browserPageId, report) },
      })
      record.driver = driver
      await this.applyEmulation(record)
    } catch (error) {
      record.driver = null
      await driver?.dispose().catch(() => {})
      page.hostKind = 'none'
      page.problem = {
        kind: 'load-failed',
        message: error instanceof Error ? error.message : 'The headless guest could not be prepared.',
      }
      this.publish(record)
      log.warn('browser_headless_open_failed', { browserPageId: page.browserPageId, message: page.problem.message })
      throw error
    }

    page.hostKind = driver.kind
    this.watchGuest(record, driver)
    if (page.problem?.kind === 'no-surface' || page.problem?.kind === 'surface-crashed') {
      delete page.problem
    }
    this.publish(record)
    log.info('browser_headless_hosted', { browserPageId: page.browserPageId })
    return driver
  }

  private startLiveness(record: PageRecord): void {
    if (record.livenessTimer || record.page.target.kind !== 'url') return
    record.livenessTimer = setInterval(() => {
      void reachable(record.page.url).then(async (isUp) => {
        if (
          !isUp ||
          !record.livenessTimer ||
          record.closing ||
          this.records.get(record.page.browserPageId) !== record
        ) return
        this.stopLiveness(record)
        record.page.loadState = 'loading'
        delete record.page.problem
        this.publish(record)
        await record.driver?.navigate({ kind: 'reload' }).catch(() => {})
      })
    }, LIVENESS_INTERVAL_MS)
    record.livenessTimer.unref?.()
  }

  private stopLiveness(record: PageRecord): void {
    if (!record.livenessTimer) return
    clearInterval(record.livenessTimer)
    record.livenessTimer = null
  }

  private publish(record: PageRecord): void {
    this.events.pageChanged(record.page)
  }
}

function stageTimer(browserPageId: string): (name: string, detail: string) => void {
  let last = Date.now()
  return (name, detail) => {
    const now = Date.now()
    log.debug('browser_snapshot_stage', { browserPageId, stage: name, detail, ms: now - last })
    last = now
  }
}

export function screencastOptionsFor(
  viewport: BrowserViewport,
  viewer: BrowserFrameCaps | null,
): BrowserScreencastOptions {
  const width = Math.round(viewport.width * viewport.deviceScaleFactor)
  const height = Math.round(viewport.height * viewport.deviceScaleFactor)
  return {
    maxWidth: Math.min(width, viewer?.maxWidth ?? width, BROWSER_FRAME_MAX_DIMENSION),
    maxHeight: Math.min(height, viewer?.maxHeight ?? height, BROWSER_FRAME_MAX_DIMENSION),
    quality: BROWSER_FRAME_QUALITY,
  }
}

const frameCapsSchema = z.object({
  maxWidth: z.number().finite().positive().transform(Math.ceil),
  maxHeight: z.number().finite().positive().transform(Math.ceil),
})

function sameScreencastOptions(a: BrowserScreencastOptions, b: BrowserScreencastOptions): boolean {
  return a.maxWidth === b.maxWidth && a.maxHeight === b.maxHeight && a.quality === b.quality
}

const RECORDING_MAX_DIMENSION = 2560
const RECORDING_FRAME_QUALITY = 95

export function recordingScreencastOptions(viewport: BrowserViewport): BrowserScreencastOptions {
  const width = viewport.width * viewport.deviceScaleFactor
  const height = viewport.height * viewport.deviceScaleFactor
  const scale = Math.min(1, RECORDING_MAX_DIMENSION / Math.max(width, height))
  return {
    maxWidth: Math.round(width * scale),
    maxHeight: Math.round(height * scale),
    quality: RECORDING_FRAME_QUALITY,
  }
}

function sameViewport(current: BrowserViewport, next: BrowserViewport): boolean {
  return (
    current.mode === next.mode
    && current.presetId === next.presetId
    && current.width === next.width
    && current.height === next.height
    && current.deviceScaleFactor === next.deviceScaleFactor
    && current.hasTouch === next.hasTouch
  )
}

function labelFor(request: BrowserOpenRequest): string {
  if (request.target.kind === 'device') return request.target.deviceId
  if (request.target.branch) return request.target.branch
  try {
    const url = new URL(request.target.url)
    return url.port ? `localhost:${url.port}` : url.host
  } catch {
    return request.target.url
  }
}

const guardedSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.json().nullable() }),
  z.object({ ok: z.literal(false), message: z.string() }),
])

const elementSchema = z.object({
  role: z.string(),
  label: z.string(),
  rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  ref: z.string(),
  identifier: z.string().optional(),
  source: z.object({ file: z.string(), line: z.number(), column: z.number() }).optional(),
  disabled: z.boolean().optional(),
  value: z.string().optional(),
  coveredBy: z.string().optional(),
})

const settleSchema = z.object({
  settled: z.boolean(),
  waitedMs: z.number(),
  loading: z.boolean(),
  url: z.string(),
  title: z.string(),
  visibleText: z.string(),
})

export type BrowserSettleResult = z.output<typeof settleSchema>

const pointsSchema = z.array(z.object({ x: z.number(), y: z.number() }))

const annotationSchema = z.object({
  id: z.string(),
  tool: z.enum(BROWSER_MARK_TOOLS),
  rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  path: pointsSchema.optional(),
  scroll: z.object({ x: z.number(), y: z.number() }).optional(),
  element: elementSchema.optional(),
  elements: z.array(elementSchema).optional(),
  note: z.string().optional(),
  createdAt: z.number(),
  number: z.number().optional(),
})

const annotationStateSchema = z.object({
  annotations: z.array(annotationSchema).catch([]).default([]),
})

function parseJson<Schema extends z.ZodType>(schema: Schema, raw: string): z.output<Schema> | null {
  let decoded: unknown
  try {
    decoded = JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = schema.safeParse(decoded)
  return parsed.success ? parsed.data : null
}

function withDialogNote(
  result: BrowserInteractResult,
  dialogs: BrowserDialogState,
  sequenceBefore: number | undefined,
): BrowserInteractResult {
  const { last } = dialogs
  if (!last || last.sequence === sequenceBefore) return result
  const note = `A ${last.type} dialog opened: "${last.message}". `
    + (last.answer ? `It was ${last.answer}.` : 'It is still open. Answer it with browser_act action "dialog".')
  return { ...result, message: result.message ? `${result.message} ${note}` : note }
}

function withOpenDialog(cause: unknown, dialogs: BrowserDialogState): Error {
  const { open } = dialogs
  const reason = cause instanceof Error ? cause.message : String(cause)
  if (!open) return cause instanceof Error ? cause : new Error(reason)
  return new Error(`${reason} A ${open.type} dialog is open: "${open.message}". Answer it with browser_act action "dialog".`)
}

async function runGuarded(driver: BrowserSurfaceDriver, expression: string): Promise<BrowserInteractResult> {
  const outcome = parseJson(guardedSchema, await driver.evaluate(guardedExpression(expression)))
  if (!outcome) return { ok: false, message: 'The page returned nothing.' }
  return outcome.ok
    ? { ok: true, value: JSON.stringify(outcome.value) }
    : { ok: false, message: outcome.message }
}

async function reachable(url: string): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1000)
  try {
    await fetch(url, { signal: controller.signal, redirect: 'manual' })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

export function browserUploadBucket(browserPageId: string): string {
  return `browser-${browserPageId}`
}

function browserUploadPath(browserPageId: string, hostPath: string): string {
  const folder = join(attachmentsRoot(), uploadFolderName(browserUploadBucket(browserPageId)))
  if (!existsSync(hostPath)) throw new Error('An uploaded file is missing. Upload it again.')
  const real = realpathSync(hostPath)
  const root = existsSync(folder) ? realpathSync(folder) : folder
  if (!real.startsWith(root + sep)) throw new Error('A browser page takes only files uploaded for it.')
  return real
}

function forgetGuestRequests(page: BrowserPage): void {
  delete page.basicAuthChallenge
  delete page.dialog
  delete page.fileChooser
}

function assetExtension(fileName: string): string {
  const extension = extname(fileName).slice(1).toLowerCase()
  return /^[a-z0-9][a-z0-9+_-]{0,15}$/.test(extension) ? extension : 'bin'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let registry: BrowserRegistry | null = null

export function initBrowserRegistry(
  events: BrowserEventSink,
  frames: BrowserFrameChannel | null = null,
  checkouts?: CheckoutService,
): BrowserRegistry {
  registry = new BrowserRegistry(events, frames, checkouts)
  return registry
}

export function browserRegistry(): BrowserRegistry {
  if (!registry) throw new Error('The browser domain is not available on this host.')
  return registry
}
