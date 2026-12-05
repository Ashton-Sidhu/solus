import { z } from 'zod'
import { assertRpcAccess, type ResourceAccess } from '../../admission/access-policy'
import { attributionOf } from '../../admission/actor'
import type { CheckoutService } from '../../git/checkout-service'
import type { HandlerCtx, SolusServer } from '../server'
import { BrowserRuntimeInstaller } from '../../browser/browser-runtime'
import type { HostEventPublisher } from '../events/host-event-publisher'
import { browserUploadBucket, initBrowserRegistry, type BrowserRegistry } from '../../browser/browser-registry'
import { createUploadToken } from './attachment-handlers'
import type { BrowserFrameChannel } from '../../browser/browser-frame-channel'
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
import { browserProfilePartition, type BrowserProfileSet } from '@solus/contracts/browser-types'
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
  deps: { events: HostEventPublisher; frames: BrowserFrameChannel; checkouts?: CheckoutService; resources?: ResourceAccess },
): BrowserRegistry {
  const runtimeInstaller = new BrowserRuntimeInstaller()
  server.register('browserRuntimeStatus', () => runtimeInstaller.status())
  server.register('browserRuntimeInstall', async () => runtimeInstaller.install())
  const registry = initBrowserRegistry({
    pageChanged: (page) => deps.events.broadcast('browser.pageChanged', { page }),
    pageClosed: (browserPageId) => deps.events.broadcast('browser.pageClosed', { browserPageId }),
    surfaceRequested: (browserPageId, sessionId) =>
      deps.events.broadcast('browser.surfaceRequested', sessionId ? { browserPageId, sessionId } : { browserPageId }),
  }, deps.frames, deps.checkouts)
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

  function drives(browserPageId: string): void {
    registry.assertDrivableBy(browserPageId, currentPersonKey())
  }

  function profileOwner(): string {
    const ownerKey = currentPersonKey()
    if (ownerKey === null) throw new Error("The host's own work has no browser profiles.")
    return ownerKey
  }

  server.register('browserListTargets', async () => {
    return discoverBrowserTargets()
  })

  server.register('browserListPages', async () => registry.list())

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

  server.register('browserClose', async (args) => {
    drives(args[0])
    return registry.close(args[0], { force: args[1] === true })
  })
  server.register('browserNavigate', async (args) => { drives(args[0]); return registry.navigate(args[0], args[1]) })
  server.register('browserSetViewport', async (args) => { drives(args[0]); return registry.setViewport(args[0], args[1]) })
  server.register('browserSetAppearance', async (args) => { drives(args[0]); return registry.setAppearance(args[0], args[1]) })
  server.register('browserSetZoom', async (args) => { drives(args[0]); return registry.setZoom(args[0], args[1]) })
  server.register('browserAnswerBasicAuth', async (args, ctx) => {
    if (ctx.principal.kind === 'system') return false
    const parsed = basicAuthArgsSchema.safeParse(args)
    if (!parsed.success) return false
    const [pageId, answer] = parsed.data
    drives(pageId)
    return registry.answerBasicAuth(pageId, answer)
  })
  server.register('browserAnswerDialog', async (args) => { drives(args[0]); return registry.answerDialog(args[0], args[1]) })
  server.register('browserFileUploadToken', async (args) => {
    drives(args[0])
    if (!registry.get(args[0])?.fileChooser) throw new Error('This page is not asking for files now.')
    return createUploadToken(browserUploadBucket(args[0]), args[1], { keepName: true })
  })
  server.register('browserAnswerFileChooser', async (args) => { drives(args[0]); return registry.answerFileChooser(args[0], args[1]) })
  server.register('browserSnapshot', async (args) => { drives(args[0]); return registry.snapshot(args[0], args[1]) })
  server.register('browserInteract', async (args, ctx) => { drives(args[0]); return registry.interact(args[0], args[1], ctx.clientId) })
  server.register('browserAttachSurface', async (args) => { drives(args[0]); return registry.attachSurface(args[0], args[1]) })
  server.register('browserDetachSurface', async (args) => { drives(args[0]); return registry.detachSurface(args[0], args[1]) })
  server.register('browserReportSurface', async (args) => {
    drives(args[0])
    registry.reportSurface(args[0], args[1])
  })
  server.register('browserClearProfile', async (args) => {
    const [projectRoot, profileId] = args
    const ownerKey = profileOwner()
    if (!browserProfileExists(ownerKey, projectRoot, profileId)) throw new Error(`No browser profile ${profileId} in this project.`)
    await registry.clearProfile(browserProfilePartition(projectRoot, profileId, ownerKey))
  })
  server.register('browserSubscribeFrames', async (args, ctx) =>
    registry.subscribeFrames(args[0], requireClientId(ctx), args[1]),
  )
  server.register('browserUnsubscribeFrames', async (args, ctx) => {
    await registry.unsubscribeFrames(args[0], requireClientId(ctx))
  })
  server.register('browserSetFrameCaps', async (args, ctx) =>
    registry.setFrameCaps(args[0], requireClientId(ctx), args[1]),
  )
  server.register('browserCaptureEvidence', async ([request], ctx) => {
    drives(request.browserPageId)
    if (request.sessionId !== undefined) {
      await assertRpcAccess('browserAttachCapture', ctx.principal, [captureSessionId.parse(request.sessionId)], deps.resources)
    }
    return captureEvidence(request, attributionOf(ctx.actor))
  })
  server.register('browserAttachCapture', async (args) => {
    const [sessionId, assetId, token] = z.tuple([
      captureSessionId, z.string().max(100), z.string().max(2048),
    ]).parse(args)
    return stageBrowserCapture(sessionId, assetId, token)
  })
  server.register('browserEvidenceOptions', async (args) => evidenceOptions(args[0]))
  server.register('browserRecordingStart', async ([browserPageId, sessionId], ctx) => {
    drives(browserPageId)
    if (sessionId !== undefined) {
      await assertRpcAccess('browserAttachCapture', ctx.principal, [captureSessionId.parse(sessionId)], deps.resources)
    }
    return recorder.start(browserPageId, 'user', sessionId)
  })
  server.register('browserRecordingStop', async (args, ctx) => {
    drives(args[0].browserPageId)
    return stopAndFileRecording(recorder, args[0], attributionOf(ctx.actor))
  })
  server.register('browserOpenDevTools', async (args) => { drives(args[0]); return registry.openDevTools(args[0]) })
  server.register('browserSetAnnotationTool', async (args) => { drives(args[0]); return registry.setAnnotationTool(args[0], args[1]) })
  server.register('browserAnnotationState', async (args) => { drives(args[0]); return registry.annotationState(args[0]) })
  server.register('browserAnnotate', async (args) => { drives(args[0]); return registry.annotate(args[0], args[1]) })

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
    const partition = browserProfilePartition(projectRoot, profileId, ownerKey)
    const open = registry.pagesOnPartition(partition)
    if (open.length > 0) {
      throw new Error(
        `${open.length} browser page${open.length === 1 ? ' is' : 's are'} still open on this profile. `
        + 'Close them first — deleting it signs them out.',
      )
    }
    await registry.clearProfile(partition)
    return publishProfiles(ownerKey, deleteBrowserProfileRow(ownerKey, projectRoot, profileId))
  })

  server.register('browserListCookieSources', async () => discoverCookieSources())
  server.register('browserRequestCookieAccess', async (args) => requestCookieAccess(args[0]))
  server.register('browserImportCookies', async (args) => importBrowserCookies(profileOwner(), args[0]))

  return registry
}
