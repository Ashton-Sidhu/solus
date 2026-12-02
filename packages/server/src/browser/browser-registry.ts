import { randomUUID } from 'crypto'
import { existsSync, realpathSync } from 'fs'
import { extname, join, sep } from 'path'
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
  BROWSER_RING_LIMIT,
  BROWSER_DOWNLOADS_KEPT,
  isBrowserProfileId,
  isBrowserZoomLevel,
  presetById,
  browserProfilePartition,
  resolveViewport,
  viewportFor,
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
import {
  clearFieldExpression,
  elementRectExpression,
  elementSnapshotExpression,
  fileInputExpression,
  guardedExpression,
  htmlDragExpression,
  isHtmlDragSourceExpression,
  selectOptionsExpression,
  settleExpression,
  snapshotChangesExpression,
  visiblePointExpression,
  webVitalsExpression,
} from './page-script'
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
  type BrowserPopup,
  type BrowserScreencastOptions,
  type BrowserSurfaceDriver,
  browserUrlForLog,
} from './surface-driver'
import type { BrowserFrameChannel } from './browser-frame-channel'
import { answerSelectMenuExpression, probeSelectMenuExpression, selectMenuProbeSchema } from './select-menu'

const log = createLogger('browser', 'browser-registry.ts')

/** How often an unreachable target is re-probed before the pane offers to
 *  reload. Slow enough to be free, fast enough that a restarted dev server
 *  comes back on its own. */
const LIVENESS_INTERVAL_MS = 3000
const DEFAULT_MAX_ELEMENTS = 120

/** Only reachable where no headless host is registered — everywhere else an
 *  unhosted page is waiting for a need, not for a pane. */
const NO_SURFACE: BrowserProblem = {
  kind: 'no-surface',
  message: 'Waiting for a browser pane to render this page.',
}

const WAIT_POLL_MS = 200
const DEFAULT_WAIT_TIMEOUT_MS = 5000

/** How long a click or a typed field waits for its element to show and to be
 *  on top. A page that is still rendering gets this long, as a person's
 *  second look would. */
const ACTION_WAIT_MS = 2000

/** How long the page's content must stay unchanged after `load` to count as
 *  settled, and the most a navigation waits for that. */
const SETTLE_QUIET_MS = 500
const SETTLE_TIMEOUT_MS = 3000

/** How long after an agent's last verb a page still counts as in use. A turn
 *  is verbs with model round trips between them, and `running` is zero for most
 *  of that wall clock (ADR 0024). Host-only: clients read presence, not time. */
export const AGENT_USE_GRACE_MS = 45_000

/** Open pages one agent session may hold, and the host may hold in all. Each
 *  page is a live surface a client may host, so an agent in a loop must not
 *  open pages without end. Idle pages are not closed for it. */
export const BROWSER_PAGES_PER_SESSION = 8
export const BROWSER_PAGES_PER_HOST = 32

interface PageRecord {
  page: BrowserPage
  driver: BrowserSurfaceDriver | null
  selectMenu?: { id: string; clientId: string }
  streamDeferredForAuth?: boolean
  /** Driver work is ordered per page. A headless open, a native handover, and
   *  a command must not replace or dispose the surface another one is using. */
  driverQueue: Promise<void>
  closing: boolean
  livenessTimer: NodeJS.Timeout | null
  /** When the current load began, so the time it took is a logged fact rather
   *  than something the next "it feels slow" has to reconstruct from RPC
   *  timestamps. Null between loads. */
  loadStartedAt: number | null
  /** The agent session that opened the page, for its page limit. */
  openedBySessionId?: string
}

/**
 * The frame watcher a recording holds. Reserved, so it keeps the stream running
 * with no client watching, and a client leaving never stops it. It is never a
 * client, so frames are not published to it.
 */
export const RECORDER_WATCHER_ID = 'solus:recorder'

/** How the registry reaches the recorder of one page. */
export interface BrowserRecordingSink {
  frame(jpeg: Uint8Array): void
  /** The page is closing. The recorder stops and saves on its own. */
  pageClosing(): void
}

export interface BrowserEventSink {
  pageChanged(page: BrowserPage): void
  pageClosed(browserPageId: string): void
  surfaceRequested(browserPageId: string, sessionId: string | undefined): void
}

/**
 * The server-authoritative browser registry.
 *
 * A page's state lives here, not in whichever client happens to be looking, so
 * an agent addresses the same page the user sees and keeps addressing it after
 * the user closes the pane. What a client owns is the surface: it hands one
 * over with `attachSurface` and takes it back with `detachSurface`, and the
 * page survives both.
 *
 * Which backend renders a page is decided here, not asked for. A desktop pane
 * showing the page hosts it natively; otherwise the headless host renders it on
 * demand, so an agent can drive a page nobody is looking at. Migration between
 * the two reloads at the same URL — the design's own admission that in-page
 * state does not cross — which is why a page is only hosted headless once
 * something actually needs it.
 */
export class BrowserRegistry {
  private records = new Map<string, PageRecord>()
  /** Which clients are watching each page's stream. Empty or absent means the
   *  page produces no frames — the "hidden panes stream nothing" rule lives
   *  here, at the source, not in a filter on the wire. */
  private frameWatchers = new Map<string, Map<string, number>>()
  /** The device pixels each watching client's pane can show. A page streams at
   *  the largest of them, so a phone watching alone is sent a phone's pixels. */
  private frameCaps = new Map<string, Map<string, BrowserFrameCaps>>()
  /** A second subscriber that arrives during a slow first open waits for the
   *  same startup result instead of returning before a stream exists. */
  private streamStarts = new Map<string, Promise<void>>()
  /** The per-page frame counter, so a client can drop a frame that decoded
   *  slower than its successor. */
  private frameSeq = new Map<string, number>()
  /** A joining viewer needs a picture even when the guest has stopped repainting. */
  private latestFrames = new Map<string, { header: BrowserFrameHeader; data: Uint8Array }>()
  /** One pending announcement per page that an agent has stopped using it.
   *  Held so a close, a shutdown, or a fresh verb cancels the old one rather
   *  than letting a stale timer clear a use that started since. */
  private agentUseTimers = new Map<string, NodeJS.Timeout>()
  /** The recording of each page that has one. */
  private recorders = new Map<string, BrowserRecordingSink>()

  constructor(
    private readonly events: BrowserEventSink,
    /** Absent on a host that cannot stream (or in a test that does not exercise
     *  it): frame subscription then fails loudly rather than silently doing
     *  nothing, the same way a drive op against no surface does. */
    private readonly frames: BrowserFrameChannel | null = null,
    private readonly checkouts?: CheckoutService,
  ) {}

  list(): BrowserPage[] {
    return [...this.records.values()].map((record) => this.projectPage(record.page))
  }

  get(browserPageId: string): BrowserPage | null {
    const page = this.records.get(browserPageId)?.page
    return page ? this.projectPage(page) : null
  }

  private projectPage(page: BrowserPage): BrowserPage {
    const cwd = page.target.kind === 'url' ? page.target.worktreePath : undefined
    return browserPageForCheckout(page, cwd ? this.checkouts?.get(cwd) : undefined)
  }

  /**
   * Open a page for one person: the page uses their jar for its whole life
   * (docs/plans/member-isolation.md §6). `ownerKey` null is the host's own work,
   * which gets an unsaved jar.
   */
  open(request: BrowserOpenRequest, ownerKey: string | null, requestingSessionId?: string): BrowserPage {
    // A page opens at the size of the pane. A preset is only ever chosen
    // deliberately — by the caller here, or by the user later — and once chosen
    // it stays until somebody chooses again.
    const preset = request.presetId ? presetById(request.presetId) : undefined
    if (request.presetId && !preset) throw new Error(`Unknown device preset: ${request.presetId}`)
    // Fixed once, here: both hosts mint the partition from it. Which profile a
    // caller *meant* is the profile store's question, answered before this point
    // — the registry owns pages, not the durable list of identities.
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
    // A page nothing is rendering is only a *problem* where nothing can render
    // it. Where the headless host exists, an unhosted page is merely waiting for
    // someone to need it.
    if (!browserHeadlessHost()) page.problem = { ...NO_SURFACE }
    this.records.set(page.browserPageId, {
      page,
      driver: null,
      driverQueue: Promise.resolve(),
      closing: false,
      livenessTimer: null,
      loadStartedAt: null,
      openedBySessionId: requestingSessionId,
    })
    if (request.target.kind === 'url' && request.target.worktreePath && this.checkouts) {
      void this.checkouts.refresh(request.target.worktreePath).catch((error) => {
        log.warn('browser_checkout_refresh_failed', { error: String(error) })
      })
    }
    this.events.pageChanged(this.projectPage(page))
    if (request.requestSurface) this.events.surfaceRequested(page.browserPageId, requestingSessionId)
    log.info('browser_page_opened', {
      browserPageId: page.browserPageId,
      targetKind: page.target.kind,
      profileId: page.profileId,
    })
    return page
  }

  /** The record is set in the same synchronous step as this check, so two
   *  opens at once cannot both take the last place. A closing page still holds
   *  its place until its surface is gone. */
  private assertPageRoom(sessionId: string | undefined): void {
    if (this.records.size >= BROWSER_PAGES_PER_HOST) {
      throw new Error(`This host has ${BROWSER_PAGES_PER_HOST} browser pages open, the most it allows. Close a page with browser_close, then open again.`)
    }
    if (!sessionId) return
    let opened = 0
    for (const record of this.records.values()) if (record.openedBySessionId === sessionId) opened++
    if (opened >= BROWSER_PAGES_PER_SESSION) {
      throw new Error(`This session has ${BROWSER_PAGES_PER_SESSION} browser pages open, the most one session may open. Close one you no longer need with browser_close, or navigate an open page with browser_navigate.`)
    }
  }

  /**
   * Close a page, unless an agent is working in it.
   *
   * The guard lives here because only the host can answer at the moment of the
   * close: a client's copy of `agentUse` is at least one event old (ADR 0024).
   * `force` is the answer to the question the refusal asked.
   */
  async close(browserPageId: string, options: { force?: boolean } = {}): Promise<BrowserCloseResult> {
    const record = this.records.get(browserPageId)
    // Already gone, or already going, is closed as far as the caller is concerned.
    if (!record || record.closing) return { closed: true }
    const use = record.page.agentUse
    if (use && !options.force && this.isInAgentUse(use)) {
      // Copied: the caller holds this across a round trip while the live one
      // keeps moving as the agent works.
      return { closed: false, reason: 'agent-use', agentUse: { ...use } }
    }
    record.closing = true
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
    log.info('browser_page_closed', { browserPageId, forced: options.force === true })
    // A popup page with no opener has nothing to send its answer to.
    for (const popup of this.records.values()) {
      if (popup.page.openerPageId === browserPageId) void this.close(popup.page.browserPageId, { force: true })
    }
    return { closed: true }
  }

  /**
   * Bracket one agent verb against a page.
   *
   * Returns the release rather than taking a callback, so every caller releases
   * in a `finally`: a verb that threw or timed out must not leave the page
   * unclosable. Releasing twice releases one hold.
   *
   * Clients only render whether `agentUse` is present, so the page is published
   * when use begins and when it lapses — not on every verb boundary, which for a
   * busy turn would be two broadcasts per click.
   */
  beginAgentUse(browserPageId: string, verb: string, sessionId?: string): () => void {
    const record = this.records.get(browserPageId)
    // A page already going away cannot be held open; the verb will fail on its own.
    if (!record || record.closing) return () => {}
    const use = this.touchAgentUse(record, verb, sessionId)
    use.running += 1
    this.stopAgentUseExpiry(browserPageId)
    let released = false
    return () => {
      if (released) return
      released = true
      // The page may have been force-closed under the verb. Nothing to release.
      const current = this.records.get(browserPageId)
      const active = current?.page.agentUse
      if (!current || !active) return
      active.running = Math.max(0, active.running - 1)
      active.at = Date.now()
      if (active.running === 0) this.scheduleAgentUseExpiry(current)
    }
  }

  /** Record that an agent touched a page without holding it — `browser_open`.
   *  A page created two seconds ago is one to ask about; it decays like any
   *  other use. */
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

  /** Publish the moment the grace window lapses, so a pane does not keep
   *  warning about an agent that finished minutes ago. */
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

  /**
   * Adopt a client's mounted `<webview>`. Desktop-local only: the server runs in
   * Electron main there and reaches the guest's `webContents` directly, so the
   * "bridge" is a function call rather than a broker.
   */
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
        // A page a remote client was already streaming keeps streaming through the
        // migration onto the guest the desktop user now watches — one source, so
        // the phone and the pane cannot show different states.
        await this.startStreamingOnCurrentDriver(record)
        // Only now does the guest go anywhere. It was mounted blank precisely so
        // that attach and emulation could happen first, and the real page could
        // lay out once at the size the user chose instead of at the window's.
        this.startInitialLoad(record)
      } catch (error) {
        // A surface the host cannot emulate is worse than no surface: the pane
        // would show a live guest at the window's own metrics while the page
        // still claims to be a phone. Refuse it, and say so where it is visible.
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

  /**
   * Take a surface back.
   *
   * A guest whose render process died still has to say so — the pane offers a
   * reload, and "waiting for a pane" in front of a dead guest would tell the
   * user to do the one thing that cannot help. A pane that simply closed leaves
   * no problem at all where the headless host exists: the page is unhosted, not
   * broken, and the next agent verb re-hosts it.
   */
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
      // The desktop pane closed, but a remote client may still be watching. Re-host
      // headless and keep its stream alive rather than going dark until the next
      // drive op. A crashed guest is not resumed — the user reloads that one.
      this.resumeStreamingIfWatched(record)
    })
  }

  /** The client owns what its guest is actually showing; the registry owns
   *  publishing it, so every other client and every agent sees the same page. */
  reportSurface(browserPageId: string, report: BrowserSurfaceReport): void {
    const record = this.records.get(browserPageId)
    if (!record) return
    const { page } = record
    // The scaffolding a guest is mounted at is never the page's address. A
    // client that reports it anyway would put `about:blank` in the toolbar of a
    // page that is about to be somewhere else.
    if (report.url === BROWSER_BLANK_URL) return
    if (report.url && report.url !== page.url) this.invalidateSelectMenu(record)
    // A navigation takes the recording overlay with the old document.
    if (page.recording && report.loadState === 'ready' && page.loadState !== 'ready') {
      this.showRecordingOverlay(record, true)
    }
    page.url = report.url || page.url
    page.title = report.title
    if (report.loadState === 'ready' && page.loadState !== 'ready' && record.loadStartedAt) {
      log.info('browser_page_load', {
        browserPageId: page.browserPageId,
        stage: 'ready',
        ms: Date.now() - record.loadStartedAt,
      })
      emitBrowserLoad({ page, startedAt: record.loadStartedAt, endedAt: Date.now() })
      record.loadStartedAt = null
    }
    page.loadState = report.loadState
    page.canGoBack = report.canGoBack
    page.canGoForward = report.canGoForward
    if (report.loadState === 'failed') {
      page.problem = {
        kind: 'target-unreachable',
        message: report.failure ?? 'The dev server is not answering on this port.',
      }
      // A load that failed is still a load, and the one an operator most wants
      // to find. Recording only the successes would make the trace a survey of
      // the pages that worked.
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
    this.publish(record)
    if (report.loadState === 'ready' && record.streamDeferredForAuth && !page.basicAuthChallenge) {
      // Chromium needs a committed document before it can start this stream.
      void this.queueDriver(record, async () => {
        if (record.streamDeferredForAuth) await this.startStreamingOnCurrentDriver(record)
      }).catch(() => {})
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
    // A pane being dragged in fill mode sends a request per frame it settles on.
    // Re-emulating an identical viewport would reload layout for nothing, and
    // every mounted client would re-render the page row behind it.
    if (sameViewport(record.page.viewport, next)) return
    record.page.viewport = next
    this.publish(record)
    if (record.driver) {
      await this.queueDriver(record, async () => this.applyEmulation(record))
      // The stream's caps are derived from the viewport, so a resize has to
      // restart it or a watcher keeps receiving frames at the old size.
      await this.startStreaming(record)
    }
  }

  /** Zoom the page as a browser zooms: it lays out at its viewport divided by the zoom. */
  async setZoom(browserPageId: string, zoomFactor: number): Promise<void> {
    if (!isBrowserZoomLevel(zoomFactor)) throw new Error(`${zoomFactor} is not a browser zoom level.`)
    const record = this.require(browserPageId)
    if ((record.page.zoomFactor ?? 1) === zoomFactor) return
    if (zoomFactor === 1) delete record.page.zoomFactor
    else record.page.zoomFactor = zoomFactor
    this.publish(record)
    if (record.driver) await this.queueDriver(record, async () => this.applyEmulation(record))
  }

  async setAppearance(browserPageId: string, appearance: BrowserAppearance): Promise<void> {
    const record = this.require(browserPageId)
    record.page.appearance = appearance
    this.publish(record)
    if (record.driver) await this.queueDriver(record, async () => this.applyEmulation(record))
  }

  /**
   * Everything an agent needs to judge a page: its structure, its screenshot,
   * and what it has been saying.
   *
   * Each stage is timed and logged because a snapshot is the one verb where a
   * stall is invisible from outside — the tool simply never answers, and the
   * agent has nothing to react to. `browser_snapshot_stage` makes the next stall
   * name itself instead of costing a round of log archaeology.
   */
  async snapshot(browserPageId: string, options: BrowserSnapshotOptions = {}): Promise<BrowserSnapshot> {
    const record = this.require(browserPageId)
    const stage = stageTimer(browserPageId)
    const startedAt = Date.now()

    return this.withDriver(record, async (driver) => {
      stage('hosted', record.page.hostKind)
      if (record.page.basicAuthChallenge) throw new Error('The page is waiting for Browser sign-in.')
      // A document replaced during the capture leaves nothing to compare, so
      // the snapshot is read again, once, from the new document.
      let snapshot = await this.readSnapshot(record, driver, options, stage)
      if (snapshot.changedDuringCapture === 'navigation') snapshot = await this.readSnapshot(record, driver, options, stage)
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

  /**
   * One snapshot: the structure, the timings, the picture, and then whether
   * the page changed while they were read. The structure read starts a watch on
   * the page's content, and the read after the screenshot ends it, so a picture
   * that may not match its elements says so instead of passing as the truth.
   */
  private async readSnapshot(
    record: PageRecord,
    driver: BrowserSurfaceDriver,
    options: BrowserSnapshotOptions,
    stage: (name: string, detail: string) => void,
  ): Promise<BrowserSnapshot> {
    const structure = parseJson(
      structureSchema,
      await driver.evaluate(elementSnapshotExpression(options.maxElements ?? DEFAULT_MAX_ELEMENTS)),
    ) ?? { title: '', url: '', elements: [] }
    stage('structure', `${structure.elements.length} elements`)
    const snapshot: BrowserSnapshot = {
      browserPageId: record.page.browserPageId,
      url: structure.url || record.page.url,
      title: structure.title || record.page.title,
      viewport: record.page.viewport,
      appearance: record.page.appearance,
      elements: structure.elements,
      console: driver.consoleEntries().slice(-BROWSER_RING_LIMIT),
      network: driver.networkEntries().slice(-BROWSER_RING_LIMIT),
      capturedAt: Date.now(),
    }
    if (structure.loading) snapshot.loading = true
    if (structure.visibleText) snapshot.visibleText = structure.visibleText
    // Read before the screenshot: the capture wakes a throttled guest and can
    // take seconds, and a page that painted something in the meantime would make
    // the timings describe a moment after the one being described.
    if (options.vitals !== false) {
      const vitals = parseJson(vitalsSchema, await driver.evaluate(webVitalsExpression()))
      if (vitals && Object.keys(vitals).length > 0) snapshot.vitals = vitals
      stage('vitals', vitals ? Object.keys(vitals).join(',') : 'none')
    }
    if (options.screenshot !== false) {
      snapshot.screenshot = await driver.captureScreenshot()
      stage('screenshot', `${Math.round(snapshot.screenshot.length / 1024)}kb`)
    }
    if (structure.watching) {
      const changes = await driver.evaluate(snapshotChangesExpression())
        .then((raw) => parseJson(changesSchema, raw))
        // A document torn down mid-read throws rather than answering.
        .catch(() => null)
      if (!changes) snapshot.changedDuringCapture = 'navigation'
      else if (changes.changes > 0 || changes.url !== structure.url) snapshot.changedDuringCapture = 'content'
      stage('changes', snapshot.changedDuringCapture ?? 'none')
    }
    return snapshot
  }

  /**
   * Wait for a page to load and stop changing, up to a bound, and say what it
   * shows. A navigation returns at `load`, and an app is rarely ready then.
   */
  async settle(browserPageId: string): Promise<BrowserSettleResult> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) => {
      const read = async () => parseJson(settleSchema, await driver.evaluate(settleExpression(SETTLE_QUIET_MS, SETTLE_TIMEOUT_MS)))
      // A redirect replaces the document under the first read; the second
      // reads the page the redirect reached.
      const settled = await read().catch(() => null) ?? await read().catch(() => null)
      return settled ?? { settled: false, waitedMs: 0, loading: true, url: record.page.url, title: record.page.title, visibleText: '' }
    })
  }

  /**
   * The picture alone, with the page facts that describe it.
   *
   * Evidence is not a snapshot: nobody reading a screenshot on a pull request
   * wants the accessibility tree, and extracting it would make a capture pay for
   * a DOM walk it never uses. Hosting rules are the snapshot's, so capturing a
   * page no pane is showing still works.
   */
  async capture(browserPageId: string): Promise<{ screenshot: string; page: BrowserPage }> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) => ({
      screenshot: await driver.captureScreenshot(),
      page: record.page,
    }))
  }

  /**
   * Hand the page's guest to Chromium's own DevTools.
   *
   * The inspector is the browser's, not a reimplementation: elements, styles,
   * network and the console, on the exact guest the pane is showing, with the
   * device emulation already applied. The cost is the CDP session — Chromium
   * allows one debugger per target — so the page is undrivable until the window
   * closes, which is why `devToolsOpen` is page state every surface can see
   * rather than a fact known only to the pane that opened it.
   */
  async openDevTools(browserPageId: string): Promise<void> {
    const record = this.require(browserPageId)
    await this.withDriver(record, async (driver) => {
      this.invalidateSelectMenu(record)
      await driver.openDevTools(() => {
        record.page.devToolsOpen = false
        this.publish(record)
        // The overrides went away with the session. The page's own state is the
        // only copy that survived, so it is what the guest is restored from.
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

  /**
   * Arm an annotation tool on a page, or disarm it.
   *
   * The overlay is injected into the guest rather than drawn by the client, so
   * one implementation serves the desktop `<webview>` a user draws on directly
   * and the streamed canvas a phone forwards taps from — and any capture taken
   * while the marks are up contains them.
   */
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

  /** What the user has marked. Re-arms the tool on the way in: the guest may
   *  have reloaded since the last read, which takes the overlay with it. */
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

  async interact(browserPageId: string, op: BrowserInteractOp, clientId?: string): Promise<BrowserInteractResult> {
    const record = this.require(browserPageId)
    return this.withDriver(record, async (driver) => {
      const dialogBefore = driver.dialogs().last?.sequence
      try {
        if (op.kind !== 'answerSelectMenu' && op.kind !== 'evaluate' && op.kind !== 'waitFor') {
          this.invalidateSelectMenu(record)
        }
        const result = op.kind === 'answerSelectMenu'
          ? await this.answerStreamedSelect(record, driver, op, clientId)
          : await this.interactWith(driver, record, op, clientId)
        return withDialogNote(result, driver.dialogs(), dialogBefore)
      } catch (error) {
        throw withOpenDialog(error, driver.dialogs())
      }
    })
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
      // Navigation, detach and unsubscribe can invalidate the press while the
      // guest runs its event handlers. Never publish that old offer.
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

  /** Give host files to the file input that an element names. */
  async setInputFiles(browserPageId: string, ref: string, paths: string[]): Promise<void> {
    const record = this.require(browserPageId)
    await this.withDriver(record, (driver) => driver.setFileInputFiles(fileInputExpression(ref), paths))
  }

  async answerBasicAuth(browserPageId: string, answer: BrowserBasicAuthAnswer): Promise<boolean> {
    const record = this.records.get(browserPageId)
    // A reply can only reach the existing guest. Never queue it behind navigation.
    if (!record || record.closing) return false
    return await record.driver?.answerBasicAuth?.(answer) ?? false
  }

  /** Answer the page's open dialog, or else the next one it opens. Returns
   *  the dialog answered now, or null when the answer waits. */
  async answerDialog(browserPageId: string, answer: BrowserDialogAnswer): Promise<BrowserDialog | null> {
    const record = this.require(browserPageId)
    // Not in the driver lane: the action that opened the dialog can hold the
    // lane while it waits for this answer.
    const driver = record.driver ?? await this.withDriver(record, async (opened) => opened)
    return driver.answerDialog(answer)
  }

  /** The dialog that waits for an answer on this page, if any. */
  openDialog(browserPageId: string): BrowserDialog | null {
    return this.records.get(browserPageId)?.driver?.dialogs().open ?? null
  }

  /**
   * Give the page's open file chooser the files a client uploaded for this
   * page, or cancel it with null. Only files in the page's own upload folder
   * may go: a client names an upload, never any file on the host.
   */
  async answerFileChooser(browserPageId: string, hostPaths: string[] | null): Promise<void> {
    const record = this.require(browserPageId)
    const paths = hostPaths?.map((path) => browserUploadPath(browserPageId, path)) ?? null
    // Not in the driver lane, as a dialog: the click that opened the chooser can hold it.
    const answered = await record.driver?.answerFileChooser(paths)
    if (!answered) throw new Error('This page is not asking for files now.')
  }

  /**
   * Make a page for a popup window that a page opened. The popup keeps the
   * guest Chromium made for it, because only that guest has `window.opener`
   * (docs/plans/browser-popups.md).
   */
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
      // The opener's target keeps the project, so the popup uses the same jar.
      target: openerPage.target,
      url: '',
      title: '',
      viewport: { ...openerPage.viewport },
      appearance: openerPage.appearance,
      profileId: openerPage.profileId,
      ownerKey: openerPage.ownerKey,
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
    const record: PageRecord = {
      page,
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

  /** Hear what this guest asks of a person, and put it on the page. */
  private watchGuest(record: PageRecord, driver: BrowserSurfaceDriver): void {
    const current = () => record.driver === driver && !record.closing
    const events: BrowserGuestEvents = {
      dialog: (open) => {
        if (!current()) return
        record.page.dialog = open
        if (open) this.invalidateSelectMenu(record)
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
    op: Exclude<BrowserInteractOp, { kind: 'answerSelectMenu' }>,
    clientId: string | undefined,
  ): Promise<BrowserInteractResult> {
    if (op.kind === 'evaluate') return runGuarded(driver, op.expression)

    // Coordinate-addressed input from a streamed surface: the client already
    // mapped a pointer to a CSS-viewport coordinate, so these go straight to the
    // guest without resolving a selector first.
    if (op.kind === 'clickAt') return this.clickStreamed(record, driver, op, clientId)
    if (op.kind === 'scrollAt') {
      await driver.scrollAt(op.x, op.y, op.deltaY)
      return { ok: true }
    }
    if (op.kind === 'insertText') {
      await driver.insertText(op.text)
      return { ok: true }
    }

    if (op.kind === 'press') {
      await driver.pressKey(op.key)
      return { ok: true }
    }

    if (op.kind === 'waitFor') {
      const deadline = Date.now() + (op.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
      for (;;) {
        const result = await runGuarded(driver, op.expression)
        if (result.ok && result.value && result.value !== 'null' && result.value !== 'false') return result
        if (Date.now() >= deadline) {
          return { ok: false, message: `Timed out waiting for: ${op.expression}` }
        }
        await delay(WAIT_POLL_MS)
      }
    }

    if (op.kind === 'scroll') {
      const point = op.ref
        ? await this.pointOf(driver, op.ref)
        : { x: record.page.viewport.width / 2, y: record.page.viewport.height / 2 }
      if (!point) return { ok: false, message: notFound(op.ref ?? '') }
      await driver.scrollAt(point.x, point.y, op.deltaY)
      return { ok: true }
    }

    if (op.kind === 'hover') {
      const point = parseJson(pointSchema, await driver.evaluate(visiblePointExpression(op.ref, true)))
      if (!point) return { ok: false, message: notFound(op.ref) }
      await driver.dispatchMouse('move', point.x, point.y)
      return { ok: true }
    }

    if (op.kind === 'select') {
      const outcome = parseJson(selectOutcomeSchema, await driver.evaluate(selectOptionsExpression(op.ref, op.values)))
      if (!outcome) return { ok: false, message: 'The page returned nothing.' }
      return 'error' in outcome ? { ok: false, message: outcome.error } : { ok: true, value: JSON.stringify(outcome.selected) }
    }

    if (op.kind === 'drag') return this.drag(driver, op.ref, op.toRef)
    return this.clickOrType(driver, op)
  }

  /** A click on an element, or a click that focuses a field and then types. */
  private async clickOrType(
    driver: BrowserSurfaceDriver,
    op: Extract<BrowserInteractOp, { kind: 'click' | 'type' }>,
  ): Promise<BrowserInteractResult> {
    const point = await this.actionablePoint(driver, op.ref)
    if (!point) return { ok: false, message: notFound(op.ref) }
    // Still covered after the wait: the click goes where a person's would, and
    // the result says where that was.
    const result: BrowserInteractResult = point.coveredBy
      ? { ok: true, message: `${op.ref} was covered by ${point.coveredBy}, so the click landed on ${point.coveredBy}.` }
      : { ok: true }

    // Type: clear first when asked, then click to focus so the guest sees a real
    // caret placement rather than a programmatic value assignment.
    if (op.kind === 'type' && op.clear) await driver.evaluate(clearFieldExpression(op.ref))
    await driver.clickAt(point.x, point.y)
    if (op.kind === 'type') await driver.insertText(op.text)
    return result
  }

  /**
   * The point a click on `ref` uses, once the element exists and is on top,
   * or after `ACTION_WAIT_MS` whatever covers it then. Waiting here is what a
   * page that is still rendering needs, and an agent would otherwise have to
   * remember to wait before every click.
   */
  private async actionablePoint(driver: BrowserSurfaceDriver, ref: string): Promise<z.output<typeof pointSchema>> {
    const deadline = Date.now() + ACTION_WAIT_MS
    for (;;) {
      const point = await this.pointOf(driver, ref)
      if ((point && !point.coveredBy) || Date.now() >= deadline) return point
      await delay(WAIT_POLL_MS)
    }
  }

  /**
   * Drag one element onto another.
   *
   * An HTML drag (`draggable`) gets its drag events from the page script,
   * because mouse events from CDP do not start one. Any other drag is a held
   * mouse moved in steps, which pointer-based drag libraries need to pass
   * their activation distance.
   */
  private async drag(driver: BrowserSurfaceDriver, ref: string, toRef: string): Promise<BrowserInteractResult> {
    const from = parseJson(pointSchema, await driver.evaluate(visiblePointExpression(ref, true)))
    if (!from) return { ok: false, message: notFound(ref) }
    const to = parseJson(pointSchema, await driver.evaluate(visiblePointExpression(toRef, false)))
    if (!to) {
      return { ok: false, message: `${toRef} is not on screen while ${ref} is. Scroll or resize so both show, then drag again.` }
    }
    if (parseJson(z.boolean(), await driver.evaluate(isHtmlDragSourceExpression(ref)))) {
      const dropped = parseJson(z.boolean(), await driver.evaluate(htmlDragExpression(ref, to)))
      return dropped ? { ok: true } : { ok: false, message: `${toRef} did not accept the drop.` }
    }
    await driver.dispatchMouse('move', from.x, from.y)
    await driver.dispatchMouse('down', from.x, from.y)
    for (let step = 1; step <= DRAG_STEPS; step++) {
      await driver.dispatchMouse(
        'move',
        from.x + ((to.x - from.x) * step) / DRAG_STEPS,
        from.y + ((to.y - from.y) * step) / DRAG_STEPS,
      )
    }
    await driver.dispatchMouse('up', to.x, to.y)
    return { ok: true }
  }

  /**
   * Send a freshly attached guest to the page's address.
   *
   * The client mounts every native guest blank, so this is what actually loads
   * the page — after CDP is attached and the emulation is applied, which is the
   * whole point of the ordering: the page lays out once, at the size the user
   * chose, instead of laying out at the window's size and reflowing when the
   * metrics override lands mid-load.
   *
   * Deliberately not awaited. `loadURL` resolves only when the page has finished
   * loading, and the client is waiting on the attach RPC — blocking it for the
   * length of a page load would delay the pane learning it has a surface at all.
   * The load reports itself through `reportSurface` like any other navigation.
   */
  private startInitialLoad(record: PageRecord): void {
    const { page } = record
    if (page.target.kind !== 'url' || !page.url) return
    const driver = record.driver
    if (!driver) return
    page.loadState = 'loading'
    record.loadStartedAt = Date.now()
    this.publish(record)
    log.info('browser_page_load', { browserPageId: page.browserPageId, stage: 'navigating', url: browserUrlForLog(page.url) })
    void driver.navigate({ kind: 'goto', url: page.url }).catch((error) => {
      // A load that fails still commits an error page, and the guest reports
      // that failure itself; this only records the reason it never started.
      log.warn('browser_initial_load_failed', {
        browserPageId: page.browserPageId,
        message: error instanceof Error ? error.message : String(error),
      })
    })
  }

  /**
   * Start streaming a page to one client.
   *
   * The first watcher is what starts the guest painting frames; later watchers
   * join a stream already running. Streaming a page hosts it if nothing else
   * has — a phone watching a page no desktop pane is showing is exactly the case
   * the headless host exists for — so this walks the same `ensureDriver` path a
   * drive op does, and fails the same way where nothing can host.
   */
  async subscribeFrames(browserPageId: string, clientId: string, caps?: BrowserFrameCaps): Promise<void> {
    const record = this.require(browserPageId)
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
    // A viewer joining a running stream may need more pixels than it carries.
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
    // The first watcher is what starts the guest. If it cannot be hosted — no
    // headless engine on this host — drop the watcher again so a retry is a
    // fresh first subscribe rather than a no-op against a page that never
    // started, and let the caller see why.
    try {
      await startup
    } catch (error) {
      await this.dropWatcher(browserPageId, clientId)
      throw error
    }
  }

  /** One client stops watching. The last one leaving stops the guest painting,
   *  so a page returns to costing nothing the moment no pane shows it. */
  unsubscribeFrames(browserPageId: string, clientId: string): Promise<void> {
    return this.dropWatcher(browserPageId, clientId)
  }

  /** A watching client's pane changed size. The stream restarts only when the
   *  largest pane does, because a restart is a fresh keyframe on every viewer. */
  async setFrameCaps(browserPageId: string, clientId: string, caps: BrowserFrameCaps): Promise<void> {
    const record = this.require(browserPageId)
    if (!this.frameWatchers.get(browserPageId)?.has(clientId)) return
    const before = this.viewerOptions(record)
    this.storeFrameCaps(browserPageId, clientId, caps)
    if (!sameScreencastOptions(before, this.viewerOptions(record))) {
      await this.restartViewerStream(record)
    }
  }

  /** Caps cross the wire from a client, so they are checked here: a malformed
   *  or absent value means the page's own pixels. */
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

  /** The caps the page streams at for its viewers right now. A viewer that
   *  named no caps gets the page's own pixels, so everyone is served. */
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

  /** A recording keeps its own caps, and a page with no guest has no stream. */
  private async restartViewerStream(record: PageRecord): Promise<void> {
    if (!record.driver || this.recorders.has(record.page.browserPageId)) return
    await this.startStreaming(record)
  }

  /** A client's connection expired. It cannot unsubscribe for itself, so the
   *  transport drops it from every page — otherwise a disconnected phone would
   *  keep a guest painting frames into the void. */
  async dropClient(clientId: string): Promise<void> {
    // Deleting the current key during a Map key iteration is safe, and
    // `dropWatcher` only ever deletes the key it was handed.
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
      // The largest pane leaving lets the stream shrink to the ones still open.
      if (record && before && !sameScreencastOptions(before, this.viewerOptions(record))) {
        await this.restartViewerStream(record)
      }
      return
    }
    this.frameWatchers.delete(browserPageId)
    this.frameCaps.delete(browserPageId)
    this.frameSeq.delete(browserPageId)
    this.latestFrames.delete(browserPageId)
    if (record) {
      await this.queueDriver(record, async () => {
        await record.driver?.stopScreencast().catch(() => {})
      })
    }
  }

  /**
   * Point the current driver's stream at this page's watchers.
   *
   * Called for the first watcher, and again whenever the thing being streamed
   * changes underneath them: a viewport resize (new caps), or a host migration
   * (new guest). `startScreencast` replaces caps and listener rather than
   * stacking, so calling it repeatedly is a restart, not a leak.
   */
  private async startStreaming(record: PageRecord): Promise<void> {
    await this.withDriver(record, async (driver) => {
      await this.startStreamingOnCurrentDriver(record, driver)
    })
  }

  private async startStreamingOnCurrentDriver(
    record: PageRecord,
    driver = record.driver,
  ): Promise<void> {
    if (!driver || record.closing) return
    const { browserPageId } = record.page
    // The pane can hide while a slow headless guest is opening. Do not start an
    // unwatched screencast after that open finishes.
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
      // Read per frame, not captured: a recording that starts or stops while
      // the stream runs must not need a second stream.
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

  /**
   * Record this page: hold the reserved watcher, stream at recording caps, and
   * show input in the guest. The page state says so, so every client and agent
   * sees the recording and can stop it. A host migration keeps the recording,
   * because the stream restarts on the new driver with the same watchers.
   */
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

  /** Stop feeding the recorder. The stream goes back to viewer caps, or stops
   *  when no client is watching. */
  async detachRecorder(browserPageId: string): Promise<void> {
    if (!this.recorders.delete(browserPageId)) return
    const record = this.records.get(browserPageId)
    if (!record) return
    record.page.recording = null
    // A closing page is about to be announced as closed; nothing to show.
    if (record.closing) return
    this.publish(record)
    this.showRecordingOverlay(record, false)
    await this.dropWatcher(browserPageId, RECORDER_WATCHER_ID)
    this.resumeStreamingIfWatched(record)
  }

  /** Best effort: an overlay that failed to appear must not fail a recording. */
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

  /** Restart the stream after the guest or its size changed, but only if someone
   *  is watching. A page with no watchers must not be hosted just because it was
   *  resized. */
  private resumeStreamingIfWatched(record: PageRecord): void {
    if (!this.frameWatchers.get(record.page.browserPageId)?.size) return
    void this.startStreaming(record).catch((error) => {
      log.warn('browser_stream_resume_failed', {
        browserPageId: record.page.browserPageId,
        message: error instanceof Error ? error.message : String(error),
      })
    })
  }

  /** The cookie jar one page's guest runs in: its owner's profile in its project. */
  partitionOf(page: BrowserPage): string {
    return browserProfilePartition(
      page.target.kind === 'url' ? page.target.projectRoot : undefined,
      page.profileId,
      page.ownerKey,
    )
  }

  /**
   * Refuse a person who is not the page's owner. A page acts with its owner's
   * cookies, so driving it, reading it through the guest, or handing it a
   * surface is the owner's alone; other people watch its frames
   * (docs/plans/member-isolation.md §6). The host's own page (owner null) is
   * driven only by the host's own work.
   */
  assertDrivableBy(browserPageId: string, personKey: string | null): void {
    const page = this.records.get(browserPageId)?.page
    // An unknown page is the verb's own error to report.
    if (!page || page.ownerKey === personKey) return
    throw new Error('This browser page is signed in as another person. You can watch it, but only they can use it.')
  }

  /** The open pages signed in to one jar. What a profile deletion has to name
   *  before it takes a live login away. */
  pagesOnPartition(partition: string): BrowserPage[] {
    return this.list().filter((page) => this.partitionOf(page) === partition)
  }

  /** Forget a profile, then reload every page using it so the pane shows the
   *  logged-out state instead of a stale rendering of the old session. */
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

  private async pointOf(
    driver: BrowserSurfaceDriver,
    ref: string,
  ): Promise<z.output<typeof pointSchema>> {
    const parsed = parseJson(pointSchema, await driver.evaluate(elementRectExpression(ref)))
    return parsed ?? null
  }

  /** What a guest must be emulating to be showing this page. One definition, so
   *  a guest handed to a pane and a guest opened headless cannot differ. */
  private emulationFor(page: BrowserPage): BrowserEmulation {
    // A sized viewport names no device, so the guest keeps the host browser's
    // own user agent: claiming to be an iPhone at 900px wide would make every
    // agent-sniffing page lie about what the user is looking at.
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
    return record
  }

  /** Add one operation to the page's driver lane. A rejected operation does not
   *  poison later cleanup or recovery work. */
  private queueDriver<T>(record: PageRecord, operation: () => Promise<T>): Promise<T> {
    const result = record.driverQueue.catch(() => {}).then(operation)
    record.driverQueue = result.then(() => {}, () => {})
    return result
  }

  private withDriver<T>(
    record: PageRecord,
    operation: (driver: BrowserSurfaceDriver) => Promise<T>,
  ): Promise<T> {
    return this.queueDriver(record, async () => operation(await this.ensureDriver(record)))
  }

  /**
   * The driver a drive op should use, opening a headless guest if the page has
   * none.
   *
   * This is the whole point of the headless host: an agent in a worktree, an
   * automation, or a phone drives a page without a desktop pane anywhere. Where
   * no headless host is registered the op still fails loudly rather than
   * succeeding against nothing.
   */
  private async ensureDriver(record: PageRecord): Promise<BrowserSurfaceDriver> {
    if (record.driver) return record.driver
    const host = browserHeadlessHost()
    if (!host) {
      throw new Error(
        'This browser page has no surface, and this host cannot render one. Open it in a '
        + 'browser pane on the desktop app, or call browser_open with show: true so a '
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

    let driver: BrowserSurfaceDriver
    try {
      // The emulation travels with the open rather than following it: only the
      // host can apply it before the guest navigates, which is what keeps the
      // page from laying out twice and lets the rings cover its own load.
      driver = await host.open({
        url: page.url,
        // The page's own profile inside the project, not the worktree's: a
        // headless page uses the same login the user obtained in a pane.
        partition: this.partitionOf(page),
        emulation: this.emulationFor(page),
        report: (report) => { this.reportSurface(page.browserPageId, report) },
      })
    } catch (error) {
      // A guest that could not be prepared — most often one that refused the
      // emulation — would render at the window's own metrics while the page
      // still claims to be a phone. Worse than no guest at all.
      page.hostKind = 'none'
      page.problem = {
        kind: 'load-failed',
        message: error instanceof Error ? error.message : 'The headless guest could not be prepared.',
      }
      this.publish(record)
      log.warn('browser_headless_open_failed', { browserPageId: page.browserPageId, message: page.problem.message })
      throw error
    }

    record.driver = driver
    page.hostKind = driver.kind
    this.watchGuest(record, driver)
    // A page that was merely unhosted, or whose last guest died, is neither now.
    // A target that is not answering still is, and its problem stays.
    if (page.problem?.kind === 'no-surface' || page.problem?.kind === 'surface-crashed') {
      delete page.problem
    }
    this.publish(record)
    log.info('browser_headless_hosted', { browserPageId: page.browserPageId })
    return driver
  }

  /**
   * While the target is unreachable, watch the port rather than the process —
   * nothing here owns the dev server, so its return is the only signal
   * available. When it answers, the page reloads itself.
   */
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

/**
 * Log each stage of a snapshot as it finishes, with the time it took.
 *
 * A snapshot that stalls produces no error and no event — the tool call simply
 * never answers. The last stage logged is then the only evidence of where it
 * stopped, which is what turns "it hangs" into a one-line diagnosis.
 */
function stageTimer(browserPageId: string): (name: string, detail: string) => void {
  let last = Date.now()
  return (name, detail) => {
    const now = Date.now()
    log.debug('browser_snapshot_stage', { browserPageId, stage: name, detail, ms: now - last })
    last = now
  }
}

/**
 * The caps a page streams at.
 *
 * The page's device pixels, cut down to what the largest viewer's pane can
 * show: a phone watching a desktop page, or a 1x screen watching a 2x page, is
 * not sent pixels it would only scale away. Chromium keeps the aspect ratio
 * inside both caps and never scales a frame up. The dimension ceiling keeps
 * even a large desktop viewport from streaming an oversized frame.
 */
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

/** The longest side a recording frame may have, in device pixels. */
const RECORDING_MAX_DIMENSION = 1920
const RECORDING_FRAME_QUALITY = 80

/**
 * The caps a page streams at while it is recording.
 *
 * Device pixels, unlike the viewer caps: a recording is an asset someone reads
 * later on a pull request, so a phone preset records at its real sharpness.
 * The longest side stays within 1920 px, which keeps the encoder and the file
 * size in bounds.
 */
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

/**
 * Everything a guest returns is I/O: the page can be anything, including a page
 * that redefined `JSON.stringify`. Each shape is parsed before the registry
 * treats it as a value.
 */
const pointSchema = z.object({ x: z.number(), y: z.number(), coveredBy: z.string().optional() }).nullable()

/** Why a drive verb found nothing, with the way out: refs belong to the page
 *  as the last snapshot saw it. */
function notFound(ref: string): string {
  return `No visible element matches ${ref}. The page may have re-rendered: take a new browser_snapshot and use its refs.`
}

const selectOutcomeSchema = z.union([z.object({ error: z.string() }), z.object({ selected: z.array(z.string()) })])

/** Mouse moves between the press and the release of a pointer drag. */
const DRAG_STEPS = 10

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

const changesSchema = z.object({ changes: z.number(), url: z.string() })

const settleSchema = z.object({
  settled: z.boolean(),
  waitedMs: z.number(),
  loading: z.boolean(),
  url: z.string(),
  title: z.string(),
  visibleText: z.string(),
})

export type BrowserSettleResult = z.output<typeof settleSchema>

/** Every member optional and non-negative: a metric that has not happened is
 *  absent, and a negative timing is a page that lied about its own clock. */
const vitalsSchema = z.object({
  ttfbMs: z.number().nonnegative().optional(),
  fcpMs: z.number().nonnegative().optional(),
  lcpMs: z.number().nonnegative().optional(),
  cls: z.number().nonnegative().optional(),
  domContentLoadedMs: z.number().nonnegative().optional(),
  loadMs: z.number().nonnegative().optional(),
})

const pointsSchema = z.array(z.object({ x: z.number(), y: z.number() }))

const annotationSchema = z.object({
  id: z.string(),
  // From the contract, never restated: a tool this does not know makes the whole
  // array fail to parse, so every mark on the page disappears because of one.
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
  // One malformed mark must not discard the rest of what the user pointed at.
  annotations: z.array(annotationSchema).catch([]).default([]),
})

const structureSchema = z.object({
  title: z.string().default(''),
  url: z.string().default(''),
  loading: z.boolean().optional(),
  visibleText: z.string().optional(),
  watching: z.boolean().optional(),
  // One malformed entry must not cost the whole snapshot; the rest still
  // describes the view.
  elements: z.array(elementSchema).catch([]).default([]),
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

/** Tell the caller when its action opened a dialog: what the page asked, and
 *  the answer it got. */
function withDialogNote(
  result: BrowserInteractResult,
  dialogs: BrowserDialogState,
  sequenceBefore: number | undefined,
): BrowserInteractResult {
  const { last } = dialogs
  if (!last || last.sequence === sequenceBefore) return result
  const note = `A ${last.type} dialog opened: "${last.message}". `
    + (last.answer ? `It was ${last.answer}.` : 'It is still open. Answer it with browser_dialog.')
  return { ...result, message: result.message ? `${result.message} ${note}` : note }
}

/** An action that failed while a dialog waits most likely waited on it. */
function withOpenDialog(error: unknown, dialogs: BrowserDialogState): unknown {
  const { open } = dialogs
  if (!open) return error
  const reason = error instanceof Error ? error.message : String(error)
  return new Error(`${reason} A ${open.type} dialog is open: "${open.message}". Answer it with browser_dialog.`)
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

/** The bucket a page's file-chooser uploads go to, apart from every conversation's. */
export function browserUploadBucket(browserPageId: string): string {
  return `browser-${browserPageId}`
}

/** A client's upload for this page, as a real path inside the page's upload folder. */
function browserUploadPath(browserPageId: string, hostPath: string): string {
  const folder = join(attachmentsRoot(), uploadFolderName(browserUploadBucket(browserPageId)))
  if (!existsSync(hostPath)) throw new Error('An uploaded file is missing. Upload it again.')
  const real = realpathSync(hostPath)
  const root = existsSync(folder) ? realpathSync(folder) : folder
  if (!real.startsWith(root + sep)) throw new Error('A browser page takes only files uploaded for it.')
  return real
}

/** A guest that is gone asks nothing more. */
function forgetGuestRequests(page: BrowserPage): void {
  delete page.basicAuthChallenge
  delete page.dialog
  delete page.fileChooser
}

/** The asset store names files by type; a name with no usable extension is plain bytes. */
function assetExtension(fileName: string): string {
  const extension = extname(fileName).slice(1).toLowerCase()
  return /^[a-z0-9][a-z0-9+_-]{0,15}$/.test(extension) ? extension : 'bin'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let registry: BrowserRegistry | null = null

/** One registry per host process. Agent verbs and RPC handlers address the same
 *  pages, which is the entire point of the state being server-owned. */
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
