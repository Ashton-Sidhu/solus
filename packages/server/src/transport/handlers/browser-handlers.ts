import { z } from 'zod'
import { BookmarkMirrors } from '../../browser/bookmark-sources'
import { isHostOwner } from '../../admission/principal'
import { browserPasswordSchema } from '@solus/contracts/browser-passwords'
import { browserPasswords, deleteProfilePasswords } from '../../browser/browser-passwords'
import { assertMachineOwner } from './vault-handlers'
import { browserLibrary, recordVisit } from '../../browser/browser-library'
import { assertRpcAccess, type ResourceAccess } from '../../admission/access-policy'
import { attributionOf } from '../../admission/actor'
import type { CheckoutService } from '../../git/checkout-service'
import type { HandlerCtx, SolusServer } from '../server'
import { BrowserRuntimeInstaller } from '../../browser/browser-runtime'
import type { HostEventPublisher } from '../events/host-event-publisher'
import { browserUploadBucket, initBrowserRegistry, type BrowserRegistry } from '../../browser/browser-registry'
import { createUploadToken } from './attachment-handlers'
import type { BrowserFrameChannel } from '../../browser/browser-frame-channel'
import { BrowserPagePublisher, type BrowserClients } from '../../browser/page-audience'
import { discoverBrowserTargets } from '../../browser/target-scanner'
import { captureEvidence, evidenceOptions, stopAndFileRecording } from '../../browser/browser-evidence'
import { initBrowserRecorder } from '../../browser/browser-recorder'
import { stageBrowserCapture } from '../../browser/capture-attachment'
import { startRecordingSweep } from '../../browser/recording-retention'
import {
  browserProfileExists,
  browserProfiles,
  createBrowserProfile,
  deleteBrowserProfileRow,
  importBrowserCookies,
  profileForOpen,
  renameBrowserProfile,
  setBrowserDefaultProfile,
} from '../../browser/browser-profiles'
import { discoverCookieSources, requestCookieAccess } from '../../browser/cookie-sources'
import { BROWSER_DEFAULT_PROFILE_ID, browserProfilePartition, type BrowserProfileSet } from '@solus/contracts/browser-types'
import { setBrowserSpanRecorder } from '../../browser/browser-emitter'
import { endSolusSpan, startSolusSpan } from '../../execution/observability/tracer'
import { currentPersonKey } from '../../connection-credentials/acting-scope'

const captureSessionId = z.string().min(1).max(256)

const basicAuthArgsSchema = z.tuple([z.string(), z.object({
  id: z.string().max(36),
  origin: z.string().max(2048),
  credentials: z.object({ username: z.string().max(4096), password: z.string().max(4096) }).nullable(),
})])

export function registerBrowserHandlers(
  server: SolusServer,
  deps: { events: HostEventPublisher; clients: BrowserClients; frames: BrowserFrameChannel; checkouts?: CheckoutService; resources?: ResourceAccess },
): BrowserRegistry {
  const runtimeInstaller = new BrowserRuntimeInstaller()
  server.register('browserRuntimeStatus', () => runtimeInstaller.status())
  server.register('browserRuntimeInstall', async () => runtimeInstaller.install())
  const registry = initBrowserRegistry({
    async visit(page, collection, readFavicon) {
      const ownerKey = await recordVisit(page, collection, readFavicon)
      if (ownerKey) deps.events.broadcast('browser.libraryChanged', { ownerKey, historyOnly: true })
    },
    libraryChanged: ownerKey => deps.events.broadcast('browser.libraryChanged', { ownerKey }),
    pageChanged: (page) => publisher.changed(page),
    audienceChanged: (pages, hideFrom) => publisher.audienceChanged(pages, hideFrom),
    pageClosed: (browserPageId) => deps.events.broadcast('browser.pageClosed', { browserPageId }),
    surfaceRequested: ({ browserPageId, ownerKey }, sessionId) =>
      deps.events.broadcast('browser.surfaceRequested', sessionId ? { browserPageId, ownerKey, sessionId } : { browserPageId, ownerKey }),
  }, deps.frames, deps.checkouts)
  const publisher = new BrowserPagePublisher(deps.events, deps.clients, (pageId, clientId) => registry.controls(pageId, clientId))
  const recorder = initBrowserRecorder(registry)
  startRecordingSweep()

  setBrowserSpanRecorder((span) => {
    const started = startSolusSpan({
      kind: span.kind,
      name: span.name,
      service: span.service,
      startedAt: span.startedAt,
      attrs: span.attrs,
      dimensions: span.dimensions,
    })
    endSolusSpan(started, { endedAt: span.endedAt, status: span.status })
  })

  function requireClientId(ctx: HandlerCtx): string {
    if (!ctx.clientId) throw new Error('Streaming a browser page requires a connected client')
    return ctx.clientId
  }

  async function drives(browserPageId: string, ctx: HandlerCtx): Promise<void> {
    await registry.assertDrivableBy(browserPageId, currentPersonKey(), ctx.principal)
    registry.assertViewerControl(browserPageId, requireClientId(ctx))
  }

  function profileOwner(): string {
    const ownerKey = currentPersonKey()
    if (ownerKey === null) throw new Error("The host's own work has no browser profiles.")
    return ownerKey
  }

  server.register('browserSitePermissions', async ([pageId, change], ctx) => {
    await drives(pageId, ctx)
    return registry.sitePermissions(pageId, z.object({
      origin: z.string().max(2048), device: z.enum(['camera','microphone','clipboard','all']), decision: z.enum(['ask','block']),
    }).optional().parse(change))
  })

  server.register('browserPasswords', async ([input], ctx) => {
    assertMachineOwner(ctx)
    const request = browserPasswordSchema.parse(input)
    await drives(request.browserPageId, ctx)
    return browserPasswords(registry, profileOwner(), request)
  })

  const mirrors = new BookmarkMirrors(owner => registry.libraryChanged(owner))
  server.register('browserBookmarkSources', ([request], ctx) => {
    assertMachineOwner(ctx)
    const owner = profileOwner()
    mirrors.resume(owner)
    return mirrors.request(owner, request)
  })

  server.register('browserLibrary', ([request], ctx) => {
    if (isHostOwner(ctx.principal)) mirrors.resume(profileOwner())
    const ownerKey = profileOwner()
    const result = browserLibrary(ownerKey, request)
    if (request.action.kind !== 'list') registry.libraryChanged(ownerKey)
    return result
  })

  server.register('browserListTargets', async () => {
    return discoverBrowserTargets()
  })

  server.register('browserListPages', async (_args, ctx) => registry.listFor(ctx.principal, ctx.clientId))

  server.register('browserSetControl', async (args, ctx) => {
    const [pageId, action, generation] = z.tuple([z.string(), z.enum(['take', 'release']), z.number().int().nonnegative()]).parse(args)
    await registry.assertDrivableBy(pageId, currentPersonKey(), ctx.principal)
    const clientId = requireClientId(ctx)
    if (!deps.clients.connected(clientId)) throw new Error('Reconnect to control this page.')
    await registry.setControl(pageId, clientId, action, generation)
  })

  server.register('browserOpen', async (args) => {
    const [request] = args
    if (request.target.kind === 'device') {
      throw new Error('Simulators and emulators open in the Devices pane. Use deviceOpen, or device_open for agents.')
    }
    if (request.target.kind === 'url' && !request.target.url.trim()) {
      throw new Error('browserOpen requires a URL')
    }
    const ownerKey = currentPersonKey()
    return registry.open({
      ...request,
      profileId: profileForOpen(
        ownerKey,
        request.target.kind === 'url' ? request.target.projectRoot : undefined,
        request.profileId,
      ),
    }, ownerKey)
  })

  server.register('browserClose', async (args, ctx) => {
    await registry.assertDrivableBy(args[0], currentPersonKey(), ctx.principal)
    if (registry.get(args[0])) registry.assertViewerControl(args[0], requireClientId(ctx), true)
    return registry.close(args[0], { force: args[1] === true })
  })
  server.register('browserNavigate', async (args, ctx) => { await drives(args[0], ctx); return registry.navigate(args[0], args[1]) })
  server.register('browserSetViewport', async (args, ctx) => { await drives(args[0], ctx); return registry.setViewport(args[0], args[1]) })
  server.register('browserSetAppearance', async (args, ctx) => { await drives(args[0], ctx); return registry.setAppearance(args[0], args[1]) })
  server.register('browserSetZoom', async (args, ctx) => { await drives(args[0], ctx); return registry.setZoom(args[0], args[1]) })
  server.register('browserAnswerBasicAuth', async (args, ctx) => {
    if (ctx.principal.kind === 'system') return false
    const parsed = basicAuthArgsSchema.safeParse(args)
    if (!parsed.success) return false
    const [pageId, answer] = parsed.data
    await drives(pageId, ctx)
    return registry.answerBasicAuth(pageId, answer)
  })
  server.register('browserAnswerDialog', async (args, ctx) => { await drives(args[0], ctx); return registry.answerDialog(args[0], args[1]) })
  server.register('browserFileUploadToken', async (args, ctx) => {
    await drives(args[0], ctx)
    if (!registry.get(args[0])?.fileChooser) throw new Error('This page is not asking for files now.')
    return createUploadToken(browserUploadBucket(args[0]), args[1], { keepName: true })
  })
  server.register('browserAnswerFileChooser', async (args, ctx) => { await drives(args[0], ctx); return registry.answerFileChooser(args[0], args[1]) })
  server.register('browserSnapshot', async (args, ctx) => { await registry.assertDrivableBy(args[0], currentPersonKey(), ctx.principal); return registry.snapshot(args[0], args[1]) })
  server.register('browserInteract', async (args, ctx) => { await drives(args[0], ctx); return registry.interact(args[0], args[1], ctx.clientId) })
  server.register('browserAttachSurface', async (args, ctx) => { await registry.assertDrivableBy(args[0], currentPersonKey(), ctx.principal); return registry.attachSurface(args[0], args[1]) })
  server.register('browserDetachSurface', async (args, ctx) => { await registry.assertDrivableBy(args[0], currentPersonKey(), ctx.principal); return registry.detachSurface(args[0], args[1]) })
  server.register('browserReportSurface', async (args, ctx) => {
    await registry.assertDrivableBy(args[0], currentPersonKey(), ctx.principal)
    registry.reportSurface(args[0], args[1])
  })
  server.register('browserClearProfile', async (args) => {
    const [projectRoot, profileId] = args
    const ownerKey = profileOwner()
    if (!browserProfileExists(ownerKey, projectRoot, profileId)) throw new Error(`No browser profile ${profileId} in this project.`)
    await registry.clearProfile(browserProfilePartition(projectRoot, profileId, ownerKey))
  })
  server.register('browserSubscribeFrames', async (args, ctx) =>
    registry.subscribeFrames(args[0], ctx.principal, requireClientId(ctx), args[1]),
  )
  server.register('browserUnsubscribeFrames', async (args, ctx) => {
    await registry.unsubscribeFrames(args[0], requireClientId(ctx))
  })
  server.register('browserSetFrameCaps', async (args, ctx) =>
    registry.setFrameCaps(args[0], requireClientId(ctx), args[1]),
  )
  server.register('browserCaptureEvidence', async ([request], ctx) => {
    await drives(request.browserPageId, ctx)
    if (request.sessionId !== undefined) {
      await assertRpcAccess('browserAttachCapture', ctx.principal, [captureSessionId.parse(request.sessionId)], deps.resources)
    }
    return captureEvidence(request, ctx.actor)
  })
  server.register('browserAttachCapture', async (args) => {
    const [sessionId, assetId, token] = z.tuple([
      captureSessionId, z.string().max(100), z.string().max(2048),
    ]).parse(args)
    return stageBrowserCapture(sessionId, assetId, token)
  })
  server.register('browserEvidenceOptions', async (args, ctx) => evidenceOptions(args[0], ctx.principal))
  server.register('browserRecordingStart', async ([browserPageId, sessionId], ctx) => {
    await drives(browserPageId, ctx)
    if (sessionId !== undefined) {
      await assertRpcAccess('browserAttachCapture', ctx.principal, [captureSessionId.parse(sessionId)], deps.resources)
    }
    return recorder.start(browserPageId, 'user', sessionId)
  })
  server.register('browserRecordingStop', async (args, ctx) => {
    await drives(args[0].browserPageId, ctx)
    return stopAndFileRecording(recorder, args[0], attributionOf(ctx.actor), ctx.actor)
  })
  server.register('browserOpenDevTools', async (args, ctx) => { await drives(args[0], ctx); return registry.openDevTools(args[0]) })
  server.register('browserSetAnnotationTool', async (args, ctx) => { await drives(args[0], ctx); return registry.setAnnotationTool(args[0], args[1]) })
  server.register('browserAnnotationState', async (args, ctx) => { await drives(args[0], ctx); return registry.annotationState(args[0]) })
  server.register('browserAnnotate', async (args, ctx) => { await drives(args[0], ctx); return registry.annotate(args[0], args[1]) })

  function publishProfiles(ownerKey: string, profiles: BrowserProfileSet): BrowserProfileSet {
    deps.events.broadcast('browser.profilesChanged', { ownerKey, profiles })
    return profiles
  }

  server.register('browserListProfiles', async (args) => browserProfiles(profileOwner(), args[0]))
  server.register('browserCreateProfile', async (args) => {
    const ownerKey = profileOwner()
    return publishProfiles(ownerKey, createBrowserProfile(ownerKey, args[0], args[1]))
  })
  server.register('browserRenameProfile', async (args) => {
    const ownerKey = profileOwner()
    return publishProfiles(ownerKey, renameBrowserProfile(ownerKey, args[0], args[1], args[2]))
  })
  server.register('browserSetDefaultProfile', async (args) => {
    const ownerKey = profileOwner()
    return publishProfiles(ownerKey, setBrowserDefaultProfile(ownerKey, args[0], args[1]))
  })

  server.register('browserDeleteProfile', async (args) => {
    const [projectRoot, profileId] = args
    const ownerKey = profileOwner()
    if (profileId === BROWSER_DEFAULT_PROFILE_ID || !browserProfileExists(ownerKey, projectRoot, profileId)) {
      throw new Error('Select a custom browser profile to delete.')
    }
    const partition = browserProfilePartition(projectRoot, profileId, ownerKey)
    const open = registry.pagesOnPartition(partition)
    if (open.length > 0) {
      throw new Error(
        `${open.length} browser page${open.length === 1 ? ' is' : 's are'} still open on this profile. `
        + 'Close them first — deleting it signs them out.',
      )
    }
    await registry.clearProfile(partition)
    deleteProfilePasswords(ownerKey, partition)
    browserLibrary(ownerKey, { projectRoot, profileId, action: { kind: 'clearHistory' } })
    registry.libraryChanged(ownerKey)
    return publishProfiles(ownerKey, deleteBrowserProfileRow(ownerKey, projectRoot, profileId))
  })

  server.register('browserListCookieSources', async () => discoverCookieSources())
  server.register('browserRequestCookieAccess', async (args) => requestCookieAccess(args[0]))
  server.register('browserImportCookies', async (args) => importBrowserCookies(profileOwner(), args[0]))

  return registry
}
