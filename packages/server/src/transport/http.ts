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
import { completeGoogleOAuthCallback } from '../google/oauth'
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
  /** Bind address: defaults to 127.0.0.1 (loopback only). Set 0.0.0.0 for remote access. */
  host?: string
  /** Current bind address when the listener can rebind without rebuilding routes. */
  getHost?: () => string
  /** Current listener port after retry/rebind. */
  getPort?: () => number
  /** Port; 0 lets the OS assign an ephemeral port. */
  port?: number
  /** User-facing name advertised to clients on the local network. */
  name?: () => string
  /** Path to the prebuilt web client `dist/` directory; if present, mounted at /. */
  staticDir?: string
  /** Whether connections must authenticate; advertised on /health so a served
   *  client knows it can connect without pairing. Defaults to true. */
  requireAuth?: () => boolean
  /** Requester addresses allowed past a require-auth bind without a token
   *  (the machine itself, the host's own tailnet). Untrusted when absent. */
  isTrustedRequester?: (address: string) => Promise<boolean>
  /** Admission by the socket's remote address, before any HTTP route runs. */
  allowRemoteAddress?: (address: string | undefined) => boolean
  /** True for a request that arrived through the tunnel's proxied listener. It is
   *  loopback on the wire and must never be trusted for it; pairing is not offered there. */
  isTunnelRequest?: (incoming: IncomingMessage) => boolean
  /**
   * A cloud machine (plans/034-one-cloud-machine-kind.md §2) and the workspace service alike:
   * pairing does not exist, on either listener. Asked on each request: a server becomes a
   * cloud machine when it registers with an organization code.
   */
  pairingDisabled?: () => boolean
  /** The open approval requests (docs/plans/add-machine-card.md). Without them, `/pair/request` does not exist. */
  pairApprovals?: PairApprovals
  /** Local CLI command, admitted with the same admin signature as `/pair/open`. */
  enableTailscaleServe?: (port: number) => Promise<{ url: string | null }>
  /** API mode (cloud-service-model.md §15): only a member's token or a host's delegated token is a credential; owners do not exist. */
  isApiMode?: boolean
  /** Verifies an account-plane access token (plans/010-standard-oauth.md) presented in a socket's handshake, as an HTTP bearer, or on a runner route.
   *  Absent on a host that is not linked: tokens are then simply not a credential here. */
  verifyAccessToken?: (token: string) => Promise<TokenVerdict>
  /**
   * A signed-in person was admitted with this token: the host makes
   * the delegations it acts for them with (sync/delegations.ts). Absent where nothing
   * acts for people: a host that is not linked, and the Solus API.
   */
  establishDelegation?: (subjectToken: string, scope: DelegationScope) => Promise<void>
  /** A guest is admitted by the share secret alone, to the one resource it names (host-sharing.md §4.1). */
  resolveShareSecret?: (secret: string) => Promise<ResolvedLinkShare | null>
  /** The Solus API only (instant-share-open.md): what a link opens, as whom, and the host to dial. */
  shareLinks?: ShareLinkResolver
  /** The workspace service's runner routes (cloud-service-model.md §16); mounted in API mode only, so the routes exist nowhere else. */
  runner?: RunnerDeliveryIntake
  sessionRepositories?: SessionRepositoryRoutes
  /** The session bundle stream to another host (docs/plans/session-storage.md §8). The download secret is the credential. */
  sessionBundles?: Pick<SessionBundleTransfers, 'download'>
  /** The session bundle pushes from another host (docs/plans/continue-on-another-host.md decision 5). The upload secret is the credential. */
  sessionBundleReceipts?: Pick<SessionBundleReceipts, 'upload'>
  /** The device hub proxy's video routes (docs/plans/native-devices.md, D2). The token is the credential. */
  deviceHub?: { serve(token: string, route: string, signal: AbortSignal, request?: Request): Promise<Response> }
  /** Long-form voice transcription implementation supplied by the host. */
  transcribeAudio?: (samples: Float32Array, options?: VoiceTranscriptionOptions) => Promise<{ error: string | null; transcript: string | null }>
  /** An integration sign-in's browser callback (docs/plans/mcp-integrations.md §4.3). The flow named by `state` decides whose token it is. */
  completeIntegrationOAuth?: (params: URLSearchParams) => Promise<{ status: 200 | 400 | 500; html: string }>
  /** The webhook receiver (docs/plans/webhooks.md §3.4). The URL token is the credential, then verification. */
  webhookReceiver?: Pick<WebhookReceiver, 'receive'>
  /** The service API for deployed apps (docs/plans/app-deploy.md §5.2). The app key is the credential. */
  appService?: Pick<AppServiceApi, 'answer'>
}

/** One call of a deployed app to the service API: a tool's input, or the payloads of its signals. */
const APP_SERVICE_MAX_BODY_BYTES = 1024 * 1024

/** The Node req/res the @hono/node-server adapter exposes as `c.env`. */
type NodeBindings = { incoming: IncomingMessage; outgoing: ServerResponse }
type Env = { Bindings: NodeBindings }
type Ctx = Context<Env>

const pairRequestSchema = z.object({
  /** The pairing link's token or the 6-digit code typed by hand; absent for a trusted requester. */
  pairToken: z.string().optional(),
  deviceLabel: z.string().optional(),
  /** The token of this device's earlier pairing, revoked once the new one is issued. */
  replacesSessionToken: z.string().optional(),
})

const revokeRequestSchema = z.object({ deviceId: z.string().min(1) })

export interface BuiltHttpServer {
  server: HttpServer
  host: string
  port: number
  /** The same routes, for a second listener that must share them (the tunnel's proxied port). */
  requestListener: RequestListener
  /** Every route registered, so a server that shares an origin can check who owns each path. */
  routes: readonly { method: string; path: string }[]
  /** The `/v1` routes, which also answer a client's socket (`solusApiRequest`); null without a Solus API. */
  solusApiRouter: SolusApiRouter | null
  /** The admission of a credential, for the socket transport's handshake (`admission/doors.ts`). */
  doors: Doors
}

/** Slow clients cannot hold a request open: every listener of these routes uses the same limits. */
export const HTTP_SERVER_TIMEOUTS = { requestTimeout: 30_000, headersTimeout: 15_000 } as const

/**
 * Builds the HTTP server. Returns a node http.Server that the caller
 * `.listen()`s separately. The host socket takes `/ws` upgrades on this server
 * before they reach Hono.
 *
 * Routing/CORS/body-parsing/static-serving are handled by Hono; the raw Node
 * request is still reachable via `c.env.incoming` (used by the multipart
 * upload). We keep our own `http.Server` via `getRequestListener` so the
 * port-retry/rebind logic in server/index.ts stays unchanged.
 */
export function buildHttpServer(opts: HttpServerOptions = {}): BuiltHttpServer {
  const host = opts.host ?? '127.0.0.1'
  const currentHost = () => opts.getHost?.() ?? host
  const currentName = () => opts.name?.() ?? hostDisplayName()
  const port = opts.port ?? 0
  const currentPort = () => opts.getPort?.() ?? port
  const pairRateLimiter = createTokenBucketRateLimiter(10, 60_000)
  // A requester polls about twice a minute; this is far above that and far below guessing.
  const approvalWaitRateLimiter = createTokenBucketRateLimiter(30, 60_000)
  let voiceTranscriptionActive = false

  const app = new Hono<Env>()

  // Every route below is authenticated (if at all) by an `Authorization`
  // bearer header, never cookies, so a cross-origin caller can't ride on an
  // implicit credential the way it could with cookie auth — wildcard origin
  // is safe. This also covers the Electron renderer, which is cross-origin
  // from this server (different scheme/host/port) once the multi-client
  // WebSocket transport replaced direct IPC.
  const publicCors = cors({
    origin: '*',
    allowMethods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['authorization', 'content-type', 'if-match', 'if-none-match', 'idempotency-key', 'solus-organization'],
    exposeHeaders: ['etag', 'location', 'retry-after', 'x-request-id'],
    // A browser asks again only after this long, so a dial costs no preflight each time (instant-share-open.md).
    maxAge: 7200,
  })
  app.use('/v1/*', publicCors)
  app.use('/health', publicCors)
  app.use('/pair', publicCors)
  // An outside app's MCP client may run in a browser: its sign-in reads these cross-origin (plans/035 §10).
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
  // After CORS, so a cross-origin client reads the 503 and its preflight still passes.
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
  /** Tailscale Serve or Funnel, or the person's own ingress (plans/035 §0.8): never a request from this machine. */
  const viaProxy = (c: Ctx): boolean => isProxiedRequest(c.env.incoming.socket.remoteAddress, c.env.incoming.headers)
  // A cloud machine has no pairing door at all: a grant is the only credential, so
  // the routes answer as if they were never there.
  const pairingDisabled = (): boolean => opts.isApiMode === true || opts.pairingDisabled?.() === true
  app.use('/pair', async (c, next) => pairingDisabled() ? c.notFound() : next())
  app.use('/pair/*', async (c, next) => pairingDisabled() ? c.notFound() : next())
  // The tunnel is a public URL. Only what a grant-holding client needs exists there:
  // the health probe, signed assets, signed uploads and signed
  // device streams (capabilities minted over the authenticated socket), and the OAuth
  // callbacks, which a sign-in started on this origin returns to and whose `state` names
  // the flow. Pairing is local authorization and has no meaning there; the LAN
  // endpoints, bearer uploads, and the served client are not offered either — a door
  // that does not exist cannot leak.
  app.use('*', async (c, next) => {
    if (!viaTunnel(c)) return next()
    const { pathname } = new URL(c.req.url)
    const offered = pathname.startsWith('/v1/') || pathname === '/health' || pathname.startsWith('/api/assets/') || pathname.startsWith('/api/uploads/') || pathname.startsWith('/api/device-hub/') || pathname === '/oauth/integration/callback' || pathname === '/oauth/google/callback' || pathname.startsWith('/hooks/') || pathname.startsWith(APP_SERVICE_PATH_PREFIX)
      // An outside app reaches the tools, and signs in, at the public address (plans/035 §10).
      || pathname === '/mcp' || pathname.startsWith('/.well-known/oauth-') || pathname.startsWith('/oauth/mcp/')
      // Another host continues a session from this one (docs/plans/session-storage.md §8).
      || pathname.startsWith(SESSION_BUNDLE_ROUTE_PREFIX)
    return offered ? next() : c.notFound()
  })
  const establishDelegation = opts.establishDelegation
  const doors = createDoors({
    place: opts.isApiMode ? 'api' : 'host',
    pairingDisabled,
    verifyAccessToken: opts.verifyAccessToken,
    resolveShareSecret: opts.resolveShareSecret,
    // The connection does not wait for the exchange; a turn that needs the delegation waits for it.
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
  /** Auth demanded of this particular caller: the bind policy, relaxed for
   *  trusted requesters (loopback, the host's own tailnet). A tunnel caller is
   *  loopback on the wire and gets no relaxation of any kind. */
  const authRequiredFor = async (c: Ctx): Promise<boolean> => {
    if (viaTunnel(c) || viaProxy(c)) return true
    // A page on another site, or a DNS-rebound name, never acts without a credential.
    if (couldBeForgedByWebPage({ host: c.req.header('host'), origin: c.req.header('origin') })) return true
    if (!(opts.requireAuth?.() ?? true)) return false
    if (!opts.isTrustedRequester) return true
    return !(await opts.isTrustedRequester(clientIp(c)))
  }
  const authorized = async (c: Ctx): Promise<boolean> =>
    !!verifySessionToken(readBearer(c)) || !(await authRequiredFor(c))

  app.get('/health', async (c) => {
    // A client sends a nonce before it trusts an `http:` route with a credential (docs/plans/host-routes.md D3).
    const nonce = c.req.query('nonce')
    const installationId = getInstallationId()
    const proof = nonce && nonce.length <= 64 ? { identityKey: hostIdentity().publicKey(), proof: hostIdentity().proveTo(nonce, installationId) } : {}
    const health = { ok: true, installationId, requireAuth: await authRequiredFor(c), ...proof }
    // Name and OS are for the local network's host picker, not for the internet.
    if (viaTunnel(c)) return c.json(health)
    return c.json({ ...health, name: currentName(), os: hostOperatingSystem() })
  })

  // The webhook receiver (docs/plans/webhooks.md §3.4). Every answer names its
  // outcome, so the cloud forwarder can tell a final answer from an offline host.
  const webhookReceiver = opts.webhookReceiver
  const hookAnswer = (c: Ctx, status: 202 | 401 | 403 | 404 | 405 | 409 | 413 | 429, outcome: string, body: { deliveryId?: string; error?: string }) => {
    c.header(WEBHOOK_OUTCOME_HEADER, outcome)
    return c.json(body, status)
  }
  app.all('/hooks/:webhookId/:token', async (c) => {
    if (!webhookReceiver) return hookAnswer(c, 404, 'not_found', { error: 'not found' })
    if (!['POST', 'PUT', 'PATCH'].includes(c.req.method)) return hookAnswer(c, 405, 'method_not_allowed', { error: 'Use POST, PUT, or PATCH.' })
    // The rest of a body that is too large is never read, so the connection closes with the answer.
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
  // Agent tools over MCP (plans/035): a run's harness with the run's token, or an outside app with its grant.
  // Outside apps sign in on every host but the Solus API server. A cloud machine has no
  // pairing, so there a member's pairing code approves; the Solus app does not.
  const appsSignIn = opts.isApiMode !== true
  // The standalone server and the desktop app both serve the web client from `staticDir`, at the host's own origin.
  const servesWebClient = !!opts.staticDir && existsSync(opts.staticDir)
  app.all('/mcp', (c) => serveMcp(c.req.raw, { appsSignIn }))
  const appSignIn = async (c: Ctx, next: () => Promise<void>) => appsSignIn ? next() : c.notFound()
  app.get('/.well-known/oauth-protected-resource', appSignIn, (c) => protectedResourceMetadata(c.req.raw))
  app.get('/.well-known/oauth-protected-resource/mcp', appSignIn, (c) => protectedResourceMetadata(c.req.raw))
  app.get('/.well-known/oauth-authorization-server', appSignIn, (c) => authorizationServerMetadata(c.req.raw))
  // Any proxy, not only the Solus tunnel: "Ask the host owner" is for the host's own network (plans/035 §0.8).
  app.all('/oauth/mcp/*', appSignIn, (c) => serveMcpOAuth(c.req.raw, { pairApprovals: pairingDisabled() ? undefined : opts.pairApprovals, proxied: viaTunnel(c) || viaProxy(c), remoteAddress: clientIp(c), hostName: currentName(), doors, servesWebClient: servesWebClient && !viaTunnel(c) }))

  // The service API (docs/plans/app-deploy.md §5.2): a deployed app asks for what Solus owns.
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

  app.get('/oauth/google/callback', async (c) => {
    const result = await completeGoogleOAuthCallback(new URL(c.req.url).searchParams)
    return c.html(result.html, result.status)
  })

  if (opts.completeIntegrationOAuth) {
    const completeIntegrationOAuth = opts.completeIntegrationOAuth
    app.get('/oauth/integration/callback', async (c) => {
      const result = await completeIntegrationOAuth(new URL(c.req.url).searchParams)
      return c.html(result.html, result.status)
    })
  }

  // The workspace service's Atlassian callback (cloud-service-model.md §22); a
  // host's sign-in lands on the loopback listener and never reaches this route.
  app.get(ATLASSIAN_CALLBACK_PATH, async (c) => {
    const page = await answerAtlassianOAuthCallback(new URL(c.req.url).searchParams)
    return c.html(page.html, page.status)
  })

  app.post('/pair', async (c) => {
    if (!pairRateLimiter.allow(clientIp(c))) return c.json({ error: 'Too many pairing attempts' }, 429)
    const body = await readJson(c, pairRequestSchema)
    const pairToken = body?.pairToken
    const deviceLabel = body?.deviceLabel?.slice(0, 64) || 'Unknown device'
    // A device the host already trusts by network position (loopback, its
    // tailnet, or the local network when the owner opted in) pairs without a
    // code. It still gets its own session token, so it stays listed and
    // revocable, and keeps working once it leaves that network.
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

  // An approval request (docs/plans/add-machine-card.md): a machine asks to pair
  // without a code, and an owner approves it. It has the exposure of `/pair`:
  // absent with pairing disabled and over the tunnel, rate limited per address.
  const pairApprovals = opts.pairApprovals
  if (pairApprovals) {
    app.post('/pair/request', async (c) => {
      if (!pairRateLimiter.allow(clientIp(c))) return c.json({ error: 'Too many pairing attempts' }, 429)
      const body = await readJson(c, pairApprovalStartRequestSchema)
      const checkCode = body ? normalizeCheckCode(body.checkCode) : null
      if (!body || !checkCode) return c.json({ error: 'Send a device label of 1 to 64 characters and a check code as XXXX-XXXX.' }, 400)
      // Behind a proxy the socket is loopback; the owner must not read that as this machine.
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
    // Reject before buffering/decoding. Otherwise concurrent maximum-size
    // requests each allocate a WAV Buffer and Float32 copy even though the
    // single-flight inference worker can consume only one.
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
    // SAFETY: a file read stream gives only bytes, so its web stream is a stream of Uint8Array.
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

  // The token is the credential: it names one device, one client, and an expiry.
  if (opts.deviceHub) {
    const deviceHub = opts.deviceHub
    app.get('/api/device-hub/:token/:route', (c) => deviceHub.serve(c.req.param('token'), c.req.param('route'), c.req.raw.signal, c.req.raw))
  }

  // The token is the credential: it names one file, its size, and an expiry.
  // The body is read straight off the socket, so a 50 MB video is never buffered.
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

  // What a share link opens and as whom (instant-share-open.md): the secret names the
  // resource; the page's own access token, when it sends one, makes a member of the
  // resource's organization open it as themselves. A wrong secret learns nothing but "not found".
  if (opts.shareLinks) {
    const shareLinks = opts.shareLinks
    app.post('/auth/share-link', async (c) => {
      const body = await readJson(c, shareLinkRequestSchema)
      const bearer = readBearer(c)
      const target = body ? await shareLinks.resolve(body.shareSecret, organizationId => organizationMemberFor(doors, bearer, organizationId)) : null
      // Named, so a page can tell "no such link" from a host's plain 404 on this path.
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

  // Static fallback for the bundled client. serveStatic streams the requested
  // file (with traversal protection + range support); the second handler is the
  // SPA fallback that serves index.html for any unmatched client-side route.
  if (opts.staticDir && servesWebClient) {
    const root = opts.staticDir
    // Registered after every dynamic/range route, so only the static fallback
    // reaches compression. Hono preserves streaming and skips 206 responses.
    app.use('*', compress())
    app.use('*', setClientCacheHeaders)
    app.get('*', serveStatic({ root }))
    // A file request that reached this point does not exist in the build. It
    // must 404: answering a stale chunk with index.html makes the browser
    // reject HTML as a module ("'text/html' is not a valid JavaScript MIME
    // type") instead of reporting the chunk as gone, which hides an
    // out-of-date tab behind an unrecoverable parse error.
    app.get('*', (c, next) => {
      // A browser navigation can name a project or file with a dot in it.
      // Missing build assets still 404, including requests that accept HTML.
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

/** A request for a build file (`/assets/index-lLoEVyX3.js`), not a client route. */
function hasFileExtension(path: string): boolean {
  const lastSegment = path.slice(path.lastIndexOf('/') + 1)
  return lastSegment.includes('.')
}

/**
 * Vite content-hashes everything under /assets, so those files may be cached
 * forever. Everything else — index.html above all — names those hashes and must
 * be revalidated, or a reload keeps booting the previous build and asking for
 * chunks the current one no longer contains.
 *
 * serveStatic's onFound runs after the response is built, so the header goes on
 * the way out instead.
 */
const setClientCacheHeaders = async (c: Ctx, next: () => Promise<void>): Promise<void> => {
  await next()
  if (c.res.status !== 200 && c.res.status !== 206) return
  c.res.headers.set(
    'cache-control',
    c.req.path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  )
}

async function readJson<T>(c: Ctx, schema: z.ZodType<T>): Promise<T | null> {
  // c.req.json() throws on an empty/invalid body; callers expect null instead.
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
  // This server has no trusted-proxy configuration. Treating an arbitrary
  // X-Forwarded-For value as identity lets unauthenticated callers manufacture
  // rate-limit buckets at will.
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

// Caps for the authenticated /upload endpoint. The server can bind to LAN/tailnet,
// so we bound files/size rather than trusting the client to be well-behaved.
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
    // Reproduce the historical on-disk name `solus-upload-<ts>-<rand>-<safeName>`
    // so filePathsToAttachments derives the same display name + extension. The
    // random segment prevents same-millisecond collisions across files in one
    // request (which would otherwise silently overwrite each other).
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

