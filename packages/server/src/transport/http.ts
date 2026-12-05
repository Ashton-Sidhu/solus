import { decodeVoiceUpload, MAX_VOICE_OPTIONS_BYTES, VOICE_UPLOAD_CONTENT_TYPE, type VoiceTranscriptionOptions } from '@solus/contracts/voice-dictionary'
import { createSolusApiRouter, type SolusApiRouter } from './solus-api/router'
import { organizationMemberFor, workspaceAdmissionFor } from './solus-api/admission'
import type { WorkspaceOperations } from '../data/workspace/operations'
import { solusApiOpenApi } from '@solus/contracts/solus-api/openapi'
import { createServer, type RequestListener, type Server as HttpServer, type IncomingMessage, type ServerResponse } from 'http'
import { createReadStream, existsSync, realpathSync } from 'fs'
import { stat as readFileStat } from 'fs/promises'
import { Readable } from 'stream'
import { randomBytes } from 'crypto'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { compress } from 'hono/compress'
import { getMimeType } from 'hono/utils/mime'
import { getRequestListener } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import formidable, { type File as FormidableFile } from 'formidable'
import { resolve as pathResolve, isAbsolute } from 'path'
import { tmpdir } from 'os'
import { z } from 'zod'
import { consumePairToken, generatePairToken, getInstallationId, getServerFingerprint, issueSessionToken, refreshSessionToken, revokeDevice, revokeSessionToken, verifyPairOpenAdminRequest, verifySessionToken } from '../admission/auth'
import { createDoors, type Doors } from '../admission/doors'
import type { PairApprovals } from '../admission/pair-approvals'
import { normalizeCheckCode, pairApprovalStartRequestSchema, pairApprovalWaitRequestSchema, type PairApprovalStart, type PairApprovalWait } from '@solus/contracts/add-machine'
import { listReachableEndpoints } from './endpoints'
import type { TokenVerdict } from '../admission/access-tokens'
import type { ResolvedLinkShare } from '../sharing/share-manager'
import type { ShareLinkResolver } from '../sharing/share-link-resolver'
import { SHARE_LINK_UNKNOWN, shareLinkRequestSchema } from '@solus/contracts/sharing'
import { registerRunnerRoutes, type RunnerDeliveryIntake } from './runner-routes'
import { registerSessionRepositoryRoutes, type SessionRepositoryRoutes } from './session-repository-routes'
import { registerSessionBundleRoute } from './session-bundle-route'
import { SESSION_BUNDLE_ROUTE_PREFIX, type SessionBundleTransfers } from '../sync/sessions/session-bundle-transfers'
import type { SessionBundleReceipts } from '../sync/sessions/session-bundle-receipts'
import { delegateFromPresentedToken, type DelegationScope } from '../sync/delegations'
import { createTokenBucketRateLimiter } from './rate-limit'
import { filePathsToAttachments } from './attachment-utils'
import { createLogger } from '../logger'
import { captureServerEvent } from '../analytics'
import { isInsideRoot } from '../paths'
import { ATLASSIAN_CALLBACK_PATH, answerOAuthCallback as answerAtlassianOAuthCallback } from '../atlassian/oauth'
import { listProjects } from '../project-config/projects-manifest'
import { readWav } from '../transcription/wav'
import { MAX_VOICE_WAV_BYTES } from '@solus/contracts/voice-audio'
import { HOST_SOCKET_PROTOCOL_VERSION } from '@solus/contracts/host-socket'
import { parseByteRange } from '../data/assets/byte-range'
import { serveAssetToken } from '../data/assets/assets'
import { getAssetSigningSecret } from '../admission/signed-token'
import { readGithubMediaToken, serveGithubMedia } from '../providers/github/media'
import { managePendingAttachment, receiveAttachmentUpload } from './handlers/attachment-handlers'
import { hostOperatingSystem } from '../platform/host-operating-system'
import { hostDisplayName } from '../platform/host-display-name'
import { hostIdentity } from '../host/host-identity'
import { WEBHOOK_MAX_BODY_BYTES, WEBHOOK_OUTCOME_HEADER } from '@solus/contracts/webhooks'
import type { WebhookReceiver } from '../execution/webhooks/receiver'
import type { AppServiceApi } from '../apps/deployments/app-service-api'
import { APP_SERVICE_PATH_PREFIX } from '@solus/contracts/app-deployments'
import { addressSourceOf, couldBeForgedByWebPage, isProxiedRequest, requestOrigin } from './web-page-requests'
import { serveMcp } from './mcp-endpoint'
import { authorizationServerMetadata, protectedResourceMetadata, serveMcpOAuth } from './mcp-oauth'

const log = createLogger('main', 'http')

export interface HttpServerOptions {
  solusApi?: { operations: WorkspaceOperations; serviceId: string; signingKey?: Buffer }
  isVerifyingUpdate?: () => boolean
  host?: string
  getHost?: () => string
  getPort?: () => number
  port?: number
  name?: () => string
  staticDir?: string
  requireAuth?: () => boolean
  isTrustedRequester?: (address: string) => Promise<boolean>
  allowRemoteAddress?: (address: string | undefined) => boolean
  isTunnelRequest?: (incoming: IncomingMessage) => boolean
  pairingDisabled?: () => boolean
  pairApprovals?: PairApprovals
  enableTailscaleServe?: (port: number) => Promise<{ url: string | null }>
  isApiMode?: boolean
  verifyAccessToken?: (token: string) => Promise<TokenVerdict>
  establishDelegation?: (subjectToken: string, scope: DelegationScope) => Promise<void>
  resolveShareSecret?: (secret: string) => Promise<ResolvedLinkShare | null>
  shareLinks?: ShareLinkResolver
  runner?: RunnerDeliveryIntake
  sessionRepositories?: SessionRepositoryRoutes
  sessionBundles?: Pick<SessionBundleTransfers, 'download'>
  sessionBundleReceipts?: Pick<SessionBundleReceipts, 'upload'>
  deviceHub?: { serve(token: string, route: string, signal: AbortSignal, request?: Request): Promise<Response> }
  transcribeAudio?: (samples: Float32Array, options?: VoiceTranscriptionOptions) => Promise<{ error: string | null; transcript: string | null }>
  completeIntegrationOAuth?: (params: URLSearchParams) => Promise<{ status: 200 | 400 | 500; html: string }>
  webhookReceiver?: Pick<WebhookReceiver, 'receive'>
  appService?: Pick<AppServiceApi, 'answer'>
}

const APP_SERVICE_MAX_BODY_BYTES = 1024 * 1024

type NodeBindings = { incoming: IncomingMessage; outgoing: ServerResponse }
type Env = { Bindings: NodeBindings }
type Ctx = Context<Env>

const pairRequestSchema = z.object({
  pairToken: z.string().optional(),
  deviceLabel: z.string().optional(),
  replacesSessionToken: z.string().optional(),
})

const revokeRequestSchema = z.object({ deviceId: z.string().min(1) })

export interface BuiltHttpServer {
  server: HttpServer
  host: string
  port: number
  requestListener: RequestListener
  routes: readonly { method: string; path: string }[]
  solusApiRouter: SolusApiRouter | null
  doors: Doors
}

export const HTTP_SERVER_TIMEOUTS = { requestTimeout: 30_000, headersTimeout: 15_000 } as const

export function buildHttpServer(opts: HttpServerOptions = {}): BuiltHttpServer {
  const host = opts.host ?? '127.0.0.1'
  const currentHost = () => opts.getHost?.() ?? host
  const currentName = () => opts.name?.() ?? hostDisplayName()
  const port = opts.port ?? 0
  const currentPort = () => opts.getPort?.() ?? port
  const pairRateLimiter = createTokenBucketRateLimiter(10, 60_000)
  const approvalWaitRateLimiter = createTokenBucketRateLimiter(30, 60_000)
  let voiceTranscriptionActive = false

  const app = new Hono<Env>()

  const publicCors = cors({
    origin: '*',
    allowMethods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['authorization', 'content-type', 'if-match', 'if-none-match', 'idempotency-key', 'solus-organization'],
    exposeHeaders: ['etag', 'location', 'retry-after', 'x-request-id'],
    maxAge: 7200,
  })
  app.use('/v1/*', publicCors)
  app.use('/health', publicCors)
  app.use('/pair', publicCors)
  app.use('/.well-known/oauth-*', publicCors)
  for (const path of ['/oauth/mcp/register', '/oauth/mcp/token', '/oauth/mcp/revoke']) app.use(path, publicCors)
  app.use('/pair/*', publicCors)
  app.use('/upload', publicCors)
  app.use('/voice/transcribe', publicCors)
  app.use('/artifact', publicCors)
  app.use('/api/assets/*', publicCors)
  app.use('/api/uploads/*', publicCors)
  app.use('/api/device-hub/*', publicCors)
  app.use('/auth/refresh', publicCors)
  app.use('/auth/revoke', publicCors)
  app.use('/runner/*', publicCors)
  app.use('*', async (c, next) => {
    if (opts.isVerifyingUpdate?.()) return c.json({ error: 'Solus is verifying an update. Try again shortly.' }, 503)
    await next()
  })

  app.onError((err, c) => {
    log.error('http_handler_error', { error: err instanceof Error ? err.message : String(err) })
    return c.json({ error: 'internal' }, 500)
  })
  app.notFound((c) => c.json({ error: 'not found' }, 404))

  const viaTunnel = (c: Ctx): boolean => opts.isTunnelRequest?.(c.env.incoming) ?? false
  const viaProxy = (c: Ctx): boolean => isProxiedRequest(c.env.incoming.socket.remoteAddress, c.env.incoming.headers)
  const pairingDisabled = (): boolean => opts.isApiMode === true || opts.pairingDisabled?.() === true
  app.use('/pair', async (c, next) => pairingDisabled() ? c.notFound() : next())
  app.use('/pair/*', async (c, next) => pairingDisabled() ? c.notFound() : next())
  app.use('*', async (c, next) => {
    if (!viaTunnel(c)) return next()
    const { pathname } = new URL(c.req.url)
    const offered = pathname.startsWith('/v1/') || pathname === '/health' || pathname.startsWith('/api/assets/') || pathname.startsWith('/api/uploads/') || pathname.startsWith('/api/device-hub/') || pathname === '/oauth/integration/callback' || pathname.startsWith('/hooks/') || pathname.startsWith(APP_SERVICE_PATH_PREFIX)
      || pathname === '/mcp' || pathname.startsWith('/.well-known/oauth-') || pathname.startsWith('/oauth/mcp/')
      || pathname.startsWith(SESSION_BUNDLE_ROUTE_PREFIX)
    return offered ? next() : c.notFound()
  })
  const establishDelegation = opts.establishDelegation
  const doors = createDoors({
    place: opts.isApiMode ? 'api' : 'host',
    pairingDisabled,
    verifyAccessToken: opts.verifyAccessToken,
    resolveShareSecret: opts.resolveShareSecret,
    onPersonToken: establishDelegation ? (verdict, token, organizationId) => void delegateFromPresentedToken(verdict, token, [organizationId], establishDelegation) : undefined,
  })
  let solusApiRouter: SolusApiRouter | null = null
  if (opts.solusApi) {
    const spec = JSON.stringify(solusApiOpenApi())
    solusApiRouter = createSolusApiRouter({
      admission: workspaceAdmissionFor(opts, doors), operations: opts.solusApi.operations,
      capabilities: { serviceId: opts.solusApi.serviceId, mode: opts.isApiMode ? 'solus-api' : 'combined-host',
        apiVersion: '1', capabilities: ['works', 'session-records', 'notifications', ...(opts.isApiMode ? ['insights' as const] : [])],
        events: { transport: 'websocket', relativePath: '/ws', protocolVersion: HOST_SOCKET_PROTOCOL_VERSION } },
      openApi: () => spec,
    })
    app.route('/v1', solusApiRouter)
  }
  const authRequiredFor = async (c: Ctx): Promise<boolean> => {
    if (viaTunnel(c) || viaProxy(c)) return true
    if (couldBeForgedByWebPage({ host: c.req.header('host'), origin: c.req.header('origin') })) return true
    if (!(opts.requireAuth?.() ?? true)) return false
    if (!opts.isTrustedRequester) return true
    return !(await opts.isTrustedRequester(clientIp(c)))
  }
  const authorized = async (c: Ctx): Promise<boolean> =>
    !!verifySessionToken(readBearer(c)) || !(await authRequiredFor(c))

  app.get('/health', async (c) => {
    const nonce = c.req.query('nonce')
    const installationId = getInstallationId()
    const proof = nonce && nonce.length <= 64 ? { identityKey: hostIdentity().publicKey(), proof: hostIdentity().proveTo(nonce, installationId) } : {}
    const health = { ok: true, installationId, requireAuth: await authRequiredFor(c), ...proof }
    if (viaTunnel(c)) return c.json(health)
    return c.json({ ...health, name: currentName(), os: hostOperatingSystem() })
  })

  const webhookReceiver = opts.webhookReceiver
  const hookAnswer = (c: Ctx, status: 202 | 401 | 403 | 404 | 405 | 409 | 413 | 429, outcome: string, body: { deliveryId?: string; error?: string }) => {
    c.header(WEBHOOK_OUTCOME_HEADER, outcome)
    return c.json(body, status)
  }
  app.all('/hooks/:webhookId/:token', async (c) => {
    if (!webhookReceiver) return hookAnswer(c, 404, 'not_found', { error: 'not found' })
    if (!['POST', 'PUT', 'PATCH'].includes(c.req.method)) return hookAnswer(c, 405, 'method_not_allowed', { error: 'Use POST, PUT, or PATCH.' })
    const tooLarge = () => {
      c.header('connection', 'close')
      return hookAnswer(c, 413, 'too_large', { error: 'The body is larger than 1 MiB.' })
    }
    if (Number(c.req.header('content-length') ?? 0) > WEBHOOK_MAX_BODY_BYTES) return tooLarge()
    let body: Buffer
    try {
      body = await readLimitedBody(c.env.incoming, WEBHOOK_MAX_BODY_BYTES)
    } catch (err) {
      if (err instanceof BodyTooLargeError) return tooLarge()
      throw err
    }
    const url = new URL(c.req.url)
    const result = await webhookReceiver.receive({
      method: c.req.method,
      via: addressSourceOf(c.env.incoming.socket.remoteAddress, c.env.incoming.headers, viaTunnel(c)),
      webhookId: c.req.param('webhookId'),
      token: c.req.param('token'),
      headers: c.req.raw.headers.entries(),
      query: url.searchParams.entries(),
      body,
    })
    return hookAnswer(c, result.status, result.outcome, result.body)
  })
  app.all('/hooks/*', (c) => hookAnswer(c, 404, 'not_found', { error: 'not found' }))
  const appsSignIn = opts.isApiMode !== true
  const servesWebClient = !!opts.staticDir && existsSync(opts.staticDir)
  app.all('/mcp', (c) => serveMcp(c.req.raw, { appsSignIn }))
  const appSignIn = async (c: Ctx, next: () => Promise<void>) => appsSignIn ? next() : c.notFound()
  app.get('/.well-known/oauth-protected-resource', appSignIn, (c) => protectedResourceMetadata(c.req.raw))
  app.get('/.well-known/oauth-protected-resource/mcp', appSignIn, (c) => protectedResourceMetadata(c.req.raw))
  app.get('/.well-known/oauth-authorization-server', appSignIn, (c) => authorizationServerMetadata(c.req.raw))
  app.all('/oauth/mcp/*', appSignIn, (c) => serveMcpOAuth(c.req.raw, { pairApprovals: pairingDisabled() ? undefined : opts.pairApprovals, proxied: viaTunnel(c) || viaProxy(c), remoteAddress: clientIp(c), hostName: currentName(), doors, servesWebClient: servesWebClient && !viaTunnel(c) }))

  const appService = opts.appService
  app.post(`${APP_SERVICE_PATH_PREFIX}*`, async (c) => {
    if (!appService) return c.json({ ok: false, error: 'This Solus has no deployed app.' }, 404)
    let body: Buffer
    try {
      body = await readLimitedBody(c.env.incoming, APP_SERVICE_MAX_BODY_BYTES)
    } catch (err) {
      if (err instanceof BodyTooLargeError) return c.json({ ok: false, error: 'The request is larger than 1 MiB.' }, 413)
      throw err
    }
    let request: z.infer<ReturnType<typeof z.json>>
    try {
      request = z.json().parse(JSON.parse(body.toString('utf8')))
    } catch {
      return c.json({ ok: false, error: 'The request is not JSON.' }, 400)
    }
    const answer = await appService.answer({ path: new URL(c.req.url).pathname, authorization: c.req.header('authorization'), body: request })
    return c.json(answer.body, answer.status)
  })

  if (opts.completeIntegrationOAuth) {
    const completeIntegrationOAuth = opts.completeIntegrationOAuth
    app.get('/oauth/integration/callback', async (c) => {
      const result = await completeIntegrationOAuth(new URL(c.req.url).searchParams)
      return c.html(result.html, result.status)
    })
  }

  app.get(ATLASSIAN_CALLBACK_PATH, async (c) => {
    const page = await answerAtlassianOAuthCallback(new URL(c.req.url).searchParams)
    return c.html(page.html, page.status)
  })

  app.post('/pair', async (c) => {
    if (!pairRateLimiter.allow(clientIp(c))) return c.json({ error: 'Too many pairing attempts' }, 429)
    const body = await readJson(c, pairRequestSchema)
    const pairToken = body?.pairToken
    const deviceLabel = body?.deviceLabel?.slice(0, 64) || 'Unknown device'
    if (!pairToken) {
      if (await authRequiredFor(c)) return c.json({ error: 'A pairing code is required' }, 401)
    } else if (!consumePairToken(pairToken)) {
      return c.json({ error: 'Invalid or expired pair token' }, 401)
    }
    const { token: sessionToken } = issueSessionToken(deviceLabel)
    const replaced = body?.replacesSessionToken ? revokeSessionToken(body.replacesSessionToken) : false
    log.info('pair_session_issued', { deviceLabel, trusted: !pairToken, replaced })
    return c.json({ sessionToken, installationId: getInstallationId(), os: hostOperatingSystem(), identityKey: hostIdentity().publicKey() })
  })

  const pairApprovals = opts.pairApprovals
  if (pairApprovals) {
    app.post('/pair/request', async (c) => {
      if (!pairRateLimiter.allow(clientIp(c))) return c.json({ error: 'Too many pairing attempts' }, 429)
      const body = await readJson(c, pairApprovalStartRequestSchema)
      const checkCode = body ? normalizeCheckCode(body.checkCode) : null
      if (!body || !checkCode) return c.json({ error: 'Send a device label of 1 to 64 characters and a check code as XXXX-XXXX.' }, 400)
      const forwardedFor = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
      const fromAddress = viaProxy(c) ? `${forwardedFor || 'unknown'} (through a proxy)` : clientIp(c)
      const started = pairApprovals.start({ deviceLabel: body.deviceLabel, checkCode, fromAddress, replacesSessionToken: body.replacesSessionToken })
      if (!started) return c.json({ error: 'Too many open approval requests. Try again later.' }, 429)
      const { request, waitToken } = started
      return c.json({ requestId: request.requestId, expiresAt: request.expiresAt, waitToken } satisfies PairApprovalStart)
    })

    app.post('/pair/request/wait', async (c) => {
      if (!approvalWaitRateLimiter.allow(clientIp(c))) return c.json({ error: 'Too many pairing attempts' }, 429)
      const body = await readJson(c, pairApprovalWaitRequestSchema)
      if (!body) return c.json({ error: 'Send the request id and its wait token.' }, 400)
      const outcome = await pairApprovals.wait(body.requestId, body.waitToken, c.req.raw.signal)
      const answer: PairApprovalWait = outcome.status === 'approved'
        ? { status: 'approved', sessionToken: outcome.granted, installationId: getInstallationId(), os: hostOperatingSystem(), identityKey: hostIdentity().publicKey() }
        : outcome
      return c.json(answer)
    })
  }

  app.post('/pair/open', async (c) => {
    if (!verifyPairOpenAdminRequest(c.env.incoming.headers)) return c.json({ error: 'Unauthorized' }, 401)
    const pairToken = generatePairToken()
    log.info('pair_token_generated', { expiresInMinutes: 5 })
    captureServerEvent('pair_token_generated', {})
    return c.json({
      token: pairToken.token,
      code: pairToken.code,
      expiresAt: pairToken.expiresAt,
      fingerprint: getServerFingerprint(),
      installationId: getInstallationId(),
      requestOrigin: requestOrigin(c.env.incoming.socket.remoteAddress, c.env.incoming.headers),
      endpoints: await listReachableEndpoints(currentHost(), currentPort()),
    })
  })

  app.post('/pair/serve', async (c) => {
    if (pairingDisabled()) return c.notFound()
    if (!verifyPairOpenAdminRequest(c.env.incoming.headers)) return c.json({ error: 'Unauthorized' }, 401)
    if (!opts.enableTailscaleServe) return c.json({ error: 'Tailscale HTTPS is not available.' }, 400)
    const body = await readJson(c, z.object({ port: z.number().int().min(1).max(65535) }))
    if (!body) return c.json({ error: 'Enter a valid HTTPS port.' }, 400)
    try { return c.json(await opts.enableTailscaleServe(body.port)) }
    catch (error) { return c.json({ error: error instanceof Error ? error.message : String(error) }, 400) }
  })

  app.post('/upload', async (c) => {
    if (!(await authorized(c))) return c.json({ error: 'Unauthorized' }, 401)
    try {
      const filePaths = await receiveMultipart(c.env.incoming)
      return c.json({ attachments: await filePathsToAttachments(filePaths) })
    } catch (err) {
      log.error('upload_failed', { error: err instanceof Error ? err.message : String(err) })
      return c.json({ error: 'upload failed' }, 500)
    }
  })

  app.post('/voice/transcribe', async (c) => {
    if (!(await authorized(c))) return c.json({ error: 'Unauthorized', transcript: null }, 401)
    if (!opts.transcribeAudio) return c.json({ error: 'Voice transcription is unavailable', transcript: null }, 503)

    const hasOptions = c.req.header('content-type') === VOICE_UPLOAD_CONTENT_TYPE
    const maxBytes = MAX_VOICE_WAV_BYTES + (hasOptions ? MAX_VOICE_OPTIONS_BYTES + 4 : 0)
    const declaredLength = Number(c.req.header('content-length') ?? 0)
    if (declaredLength > maxBytes) {
      return c.json({ error: 'Voice recording exceeds the 60 minute limit', transcript: null }, 413)
    }
    if (voiceTranscriptionActive) {
      return c.json({ error: 'Voice transcription is already in progress', transcript: null }, 429)
    }
    voiceTranscriptionActive = true

    try {
      const body = await readLimitedBody(c.env.incoming, maxBytes)
      const upload = hasOptions ? decodeVoiceUpload(body) : { wav: body, options: undefined }
      if (upload.wav.byteLength > MAX_VOICE_WAV_BYTES) throw new BodyTooLargeError()
      const samples = readWav(Buffer.from(upload.wav.buffer, upload.wav.byteOffset, upload.wav.byteLength))
      return c.json(await opts.transcribeAudio(samples, upload.options))
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        return c.json({ error: 'Voice recording exceeds the 60 minute limit', transcript: null }, 413)
      }
      return c.json({
        error: err instanceof Error ? err.message : 'Invalid voice recording',
        transcript: null,
      }, 400)
    } finally {
      voiceTranscriptionActive = false
    }
  })

  app.get('/artifact', async (c) => {
    if (!(await authorized(c))) return c.json({ error: 'Unauthorized' }, 401)
    const rawPath = c.req.query('p')
    if (!rawPath || !isAbsolute(rawPath)) return c.json({ error: 'absolute path required' }, 400)

    const filePath = await resolveKnownProjectFile(rawPath)
    if (!filePath) return c.json({ error: 'not found' }, 404)

    let stat
    try {
      stat = await readFileStat(filePath)
    } catch {
      return c.json({ error: 'not found' }, 404)
    }
    if (!stat.isFile()) return c.json({ error: 'not found' }, 404)

    const requestedRange = c.req.header('range')
    const range = parseByteRange(requestedRange, stat.size)
    if (requestedRange && !range) {
      return new Response(null, {
        status: 416,
        headers: {
          'accept-ranges': 'bytes',
          'content-range': `bytes */${stat.size}`,
        },
      })
    }

    const type = getMimeType(filePath) ?? 'application/octet-stream'
    const start = range?.start ?? 0
    const end = range?.end ?? stat.size - 1
    const fileStream = createReadStream(filePath, range ? { start, end } : undefined)
    const headers = {
      'content-type': type,
      'content-length': String(range ? end - start + 1 : stat.size),
      'accept-ranges': 'bytes',
      'content-security-policy': "default-src 'none'; img-src data: *; style-src 'unsafe-inline'",
    }
    if (range) Object.assign(headers, { 'content-range': `bytes ${start}-${end}/${stat.size}` })
    return new Response(Readable.toWeb(fileStream) as ReadableStream<Uint8Array>, {
      status: range ? 206 : 200,
      headers,
    })
  })

  const serveSignedAsset = (c: Ctx) => {
    const token = c.req.param('token')
    if (!token) return new Response('Missing asset token', { status: 400 })
    const githubMedia = readGithubMediaToken(token, getAssetSigningSecret())
    if (githubMedia) {
      return serveGithubMedia(githubMedia, { method: c.req.method, range: c.req.header('range'), ifRange: c.req.header('if-range') })
    }
    return serveAssetToken(token, {
      method: c.req.method,
      range: c.req.header('range'),
    })
  }
  app.get('/api/assets/:token', serveSignedAsset)
  app.on('HEAD', '/api/assets/:token', serveSignedAsset)

  if (opts.deviceHub) {
    const deviceHub = opts.deviceHub
    app.get('/api/device-hub/:token/:route', (c) => deviceHub.serve(c.req.param('token'), c.req.param('route'), c.req.raw.signal, c.req.raw))
  }

  app.post('/api/uploads/:token', (c) => receiveAttachmentUpload(c.req.param('token'), {
    contentLength: c.req.header('content-length'),
    body: c.env.incoming,
  }))
  app.get('/api/uploads/:token/pending', (c) => managePendingAttachment(c.req.param('token'), 'HEAD'))
  app.post('/api/uploads/:token/pending', (c) => managePendingAttachment(c.req.param('token'), 'POST'))
  app.delete('/api/uploads/:token/pending', (c) => managePendingAttachment(c.req.param('token'), 'DELETE'))

  app.post('/auth/refresh', (c) => {
    const refreshed = refreshSessionToken(readBearer(c))
    if (!refreshed) return c.json({ error: 'Unauthorized' }, 401)
    return c.json({ sessionToken: refreshed, installationId: getInstallationId() })
  })

  if (opts.shareLinks) {
    const shareLinks = opts.shareLinks
    app.post('/auth/share-link', async (c) => {
      const body = await readJson(c, shareLinkRequestSchema)
      const bearer = readBearer(c)
      const target = body ? await shareLinks.resolve(body.shareSecret, organizationId => organizationMemberFor(doors, bearer, organizationId)) : null
      if (!target) return c.json({ error: { code: SHARE_LINK_UNKNOWN } }, 404)
      return c.json(target, { headers: { 'cache-control': 'no-store' } })
    })
  }

  registerRunnerRoutes(app, opts)
  registerSessionRepositoryRoutes(app, opts)
  registerSessionBundleRoute(app, opts.sessionBundles, opts.sessionBundleReceipts)

  app.post('/auth/revoke', async (c) => {
    if (!verifySessionToken(readBearer(c))) return c.json({ error: 'Unauthorized' }, 401)
    const body = await readJson(c, revokeRequestSchema)
    if (!body) return c.json({ error: 'deviceId required' }, 400)
    revokeDevice(body.deviceId)
    return c.json({ ok: true })
  })

  if (opts.staticDir && servesWebClient) {
    const root = opts.staticDir
    app.use('*', compress())
    app.use('*', setClientCacheHeaders)
    app.get('*', serveStatic({ root }))
    app.get('*', (c, next) => {
      const isDocument = c.req.header('accept')?.includes('text/html')
        && !c.req.path.startsWith('/assets/')
      return hasFileExtension(c.req.path) && !isDocument ? c.notFound() : next()
    })
    app.get('*', serveStatic({ root, path: 'index.html' }))
  }

  const requestListener = getRequestListener(app.fetch, { overrideGlobalObjects: false })
  const server = createServer(HTTP_SERVER_TIMEOUTS, (request, response) => {
    if (opts.allowRemoteAddress?.(request.socket.remoteAddress) === false) {
      response.writeHead(403).end()
      return
    }
    requestListener(request, response)
  })
  return { server, host, port, requestListener, routes: app.routes.map(({ method, path }) => ({ method, path })), solusApiRouter, doors }
}

function hasFileExtension(path: string): boolean {
  const lastSegment = path.slice(path.lastIndexOf('/') + 1)
  return lastSegment.includes('.')
}

const setClientCacheHeaders = async (c: Ctx, next: () => Promise<void>): Promise<void> => {
  await next()
  if (c.res.status !== 200 && c.res.status !== 206) return
  c.res.headers.set(
    'cache-control',
    c.req.path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  )
}

async function readJson<T>(c: Ctx, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const result = schema.safeParse(await c.req.json())
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function readBearer(c: Ctx): string {
  const header = c.req.header('authorization')
  if (!header || !header.toLowerCase().startsWith('bearer ')) return ''
  return header.slice(7).trim()
}

function clientIp(c: Ctx): string {
  return c.env.incoming.socket.remoteAddress || 'unknown'
}

async function resolveKnownProjectFile(rawPath: string): Promise<string | null> {
  let target: string
  try {
    target = realpathSync(pathResolve(rawPath))
  } catch {
    return null
  }

  const projects = await listProjects().catch((err) => {
    log.warn('artifact_project_lookup_failed', { error: err instanceof Error ? err.message : String(err) })
    return []
  })

  for (const project of projects) {
    try {
      const root = realpathSync(project.path)
      if (isInsideRoot(root, target)) return target
    } catch {}
  }

  return null
}


const MAX_UPLOAD_FILES = 20
const MAX_UPLOAD_FILE_BYTES = 100 * 1024 * 1024

class BodyTooLargeError extends Error {}

async function readLimitedBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let totalBytes = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    totalBytes += buffer.length
    if (totalBytes > maxBytes) throw new BodyTooLargeError()
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, totalBytes)
}

async function receiveMultipart(req: IncomingMessage): Promise<string[]> {
  const form = formidable({
    uploadDir: tmpdir(),
    keepExtensions: true,
    maxFiles: MAX_UPLOAD_FILES,
    maxFileSize: MAX_UPLOAD_FILE_BYTES,
    filename: (name, ext) => {
      const safeName = `${name}${ext}`.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'upload'
      return `solus-upload-${Date.now()}-${randomBytes(4).toString('hex')}-${safeName}`
    },
  })

  const [, files] = await form.parse(req)
  return Object.values(files)
    .flat()
    .filter((file): file is FormidableFile => !!file)
    .map((file) => file.filepath)
}

