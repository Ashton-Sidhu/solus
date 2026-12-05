import { sql } from 'drizzle-orm'
import type { WebhookAdminPort } from '@solus/contracts/webhook-admin'
import { registerWebhookAdminHandlers } from './transport/handlers/webhook-admin-handlers'
import { createServer, type RequestListener, type Server as HttpServer } from 'node:http'
import { workspacePresence } from './transport/solus-api/presence'
import { onWorkspaceProjectsChanged } from './projects/workspace-projects'
import { z } from 'zod'
import { DEFAULT_SERVER_PORT } from '@solus/contracts/types'
import { SOLUS_API_AUDIENCE } from '@solus/contracts/uplink'
import { type HostRoute } from '@solus/contracts/host-routes'
import { getInstallationId } from './admission/auth'
import { AccessTokenVerifier } from './admission/access-tokens'
import { applyApiMode, apiModeConfig } from './host/api-mode'
import { solusApiSettings } from './host/solus-api-settings'
import { closeDatabase, getDatabase } from './db/database'
import { closeDb } from './db'
import { ShareManager } from './sharing/share-manager'
import { ShareLinkResolver } from './sharing/share-link-resolver'
import { eventVisibleTo } from './sharing/event-audience'
import { onTasksChanged } from './data/tasks/task-store'
import { onWorkDeleted, onWorksChanged } from './data/works/work-events'
import { onWorkReviewsChanged } from './data/works/work-reviews'
import { publishNotificationChanges } from './notifications/hub-events'
import { WorkLiveManager } from './work-live/work-live-manager'
import { installWorkLiveBridge } from './data/works/work-live-bridge'
import { startWorkStorage } from './sync/works/work-storage-runtime'
import { sessionRemoteProvider } from './sync/sessions/session-remote-provider'
import { personMirrorScope, personOfMirrorScope } from './data/sessions/mirror-scope'
import { hasTranscript } from './data/sessions/transcript-reads'
import { userKey } from '@solus/contracts/user'
import { readSessionRepository } from './data/sessions/session-repositories'
import { formatSessionCloudScope } from '@solus/contracts/session-repositories'
import { createWorkspaceOperations } from './data/workspace/service'
import { applyRunnerDelivery } from './sync/runner-intake'
import { SolusServer } from './transport/server'
import { ActingIdentities, useActingIdentities, withHostScope } from './execution/seats/acting-identity'
import { buildHttpServer, HTTP_SERVER_TIMEOUTS } from './transport/http'
import { answerSocketRequest } from './transport/solus-api/router'
import { attachWebSocketTransport } from './transport/websocket'
import { ClientEventRegistry } from './transport/events/client-event-registry'
import { HostEventPublisher } from './transport/events/host-event-publisher'
import { registerSolusApiHandlers } from './transport/solus-api/service-handlers'
import { onSessionStateChanged } from './data/sessions/session-states'
import { publishSessionViewChanges } from './transport/events/session-view-events'
import { publishPersonHistoryChanges } from './transport/events/person-history-events'
import { PersonConnections } from './transport/events/person-connections'
import { organizationPrSync } from './prs/organization-pr-sync'
import type { PrSync } from './prs/pr-sync'
import { useAccountCredentialSource, type AccountCredentialSource } from './connection-credentials/connection-credentials'

/**
 * The record service without a listener: the request handler, the live transport,
 * and every subscription that feeds it. No SessionRuntime, agent backend, automation
 * scheduler, or browser host is constructed (plans/013-unified-cloud-application.md §4).
 *
 * Ownership: the service owns its subscriptions, the live transport, and the record
 * database, and releases all three in `close`. The caller owns the HTTP server the
 * transport is attached to. Shutdown runs in this order: the caller stops accepting
 * requests, ends live connections (`closeLiveTransport`; an upgraded socket would
 * otherwise hold the server open), waits for requests in flight, then calls `close`.
 */
export interface SolusApiService {
  readonly server: SolusServer
  /** Answers every record path (`isRecordServicePath`); the live transport answers `/ws` before it. */
  readonly requestListener: RequestListener
  /** The routes `requestListener` registers, for the route-ownership guard. */
  readonly routes: readonly { method: string; path: string }[]
  /** Attaches `/ws` (polling and upgrade) to the server that calls `requestListener`. Once only, before it accepts traffic. */
  attachLiveTransport(http: HttpServer): void
  /**
   * Idempotent. Disconnects every live client with the restart close
   * (`HOST_SOCKET_CLOSE.restarting`): the service stops only to be replaced, so
   * clients dial again at once and do not show the drop. The record database
   * stays open for requests in flight.
   */
  closeLiveTransport(): void
  /** Idempotent. Ends live connections and subscriptions, then closes the record database. */
  close(): Promise<void>
}

export interface SolusApiServiceOptions {
  /** Use the current Postgres schema when another Cloud process owns migrations. */
  existingDatabase?: boolean
  /** The bind address the connection handlers advertise. */
  host: string
  /** The listener's port, read when a client asks; the caller knows it only after listening. */
  port: () => number
  staticDir?: string
  /** The routes the directory knows for one host, for a share link's page to dial (instant-share-open.md); none when the caller keeps no directory. */
  hostRoutes?: (hostId: string) => Promise<HostRoute[]>
  /**
   * A person's credential, read from the cloud vault where the account plane runs
   * in the same process (solus-cloud) by its ref. With it, the service
   * keeps its organization sessions' pull requests fresh as their owners
   * (docs/plans/session-archive.md); without it, it reads none.
   */
  accountCredential?: AccountCredentialSource
  /**
   * Solus Cloud's organization admin view of webhooks (docs/plans/webhooks.md §2.7):
   * the `webhooks` items of a host's delivery queue go to it, and `webhookAdminList`,
   * `webhookAdminPause`, and `webhookAdminResume` call it. Without it those methods do
   * not exist and the items keep nothing.
   */
  webhookAdmin?: WebhookAdminPort
}

/** The service's own work runs as the host; each request sets its person's scope (plans/019-acting-identity.md). */
export function createSolusApiService(options: SolusApiServiceOptions): Promise<SolusApiService> {
  return withHostScope(() => createSolusApiServiceAsHost(options))
}

async function createSolusApiServiceAsHost(options: SolusApiServiceOptions): Promise<SolusApiService> {
  applyApiMode()
  // Requests read account connections as their person; the service starts no member process.
  useActingIdentities(new ActingIdentities({
    memberToken: async () => null,
    fetchLogin: async () => { throw new Error('The Solus API reads no GitHub login.') },
    memberHome: () => { throw new Error('The Solus API runs no process for a member.') },
    gitHelper: () => null,
    now: Date.now,
  }))
  const settings = solusApiSettings(true, getInstallationId())
  const tokens = new AccessTokenVerifier({ ...apiModeConfig(), audience: SOLUS_API_AUDIENCE })
  const db = getDatabase({ migrate: !options.existingDatabase })
  try {
    await db.get(sql`SELECT 1 AS ready`)
  } catch (error) {
    await closeDatabase(); closeDb(); throw error
  }
  const shares = new ShareManager({ db })
  const server = new SolusServer()
  server.useRoles(new Set(['collaboration']))
  server.useResourceAccess(shares)
  let socket: ReturnType<typeof attachWebSocketTransport> | undefined
  const clients = new ClientEventRegistry(async (clientId, event) => {
    const principal = socket?.principalOf(clientId)
    if (!principal) return false
    if (event.type === 'session.headChanged') {
      if (principal.kind !== 'org-member' && (principal.kind !== 'owner' || principal.via !== 'grant')) return false
      if (await readSessionRepository(db, formatSessionCloudScope('person', principal.userId), event.payload.sessionId)) return true
      if (principal.kind !== 'org-member') return false
      const organization = await readSessionRepository(db, formatSessionCloudScope('organization', principal.organizationId), event.payload.sessionId)
      return !!organization && await shares.roleFor(principal, { kind: 'session', id: event.payload.sessionId }) !== 'none'
    }
    if (await eventVisibleTo(principal, event, shares)) return true
    // The share rows give no role on a personal session: its owner hears of the rows in their own mirror scope.
    return event.type === 'session.transcriptChanged' && principal.kind === 'org-member'
      && hasTranscript(personMirrorScope(principal.userId), event.payload.sessionId)
  })
  const events = new HostEventPublisher(clients)
  // Organization works are edited live here, where they are stored (work review plan, phase 3b).
  const workLive = new WorkLiveManager({ publish: (clientIds, type, payload) => { void events.publishToRoom({ kind: 'work', id: payload.workId }, clientIds, type, payload) } })
  let workStorageRuntime: Awaited<ReturnType<typeof startWorkStorage>> | undefined
  let sessionStorage: Awaited<ReturnType<typeof sessionRemoteProvider>>
  try {
    workStorageRuntime = await startWorkStorage({ database: getDatabase, cloud: true, flushLive: workId => workLive.flushPersisted(workId) })
    sessionStorage = await sessionRemoteProvider(db)
  } catch (error) {
    await workStorageRuntime?.stop()
    await closeDatabase(); closeDb(); throw error
  }
  const uninstallWorkLive = installWorkLiveBridge(workLive.bridge())
  // A personal session has no record and no share row here. Its owner is the person
  // whose own mirror scope holds its rows; only their personal token writes that scope.
  server.useResourceAccess({ standingFor: async (principal, resource) => {
    if (resource.kind === 'session' && principal.kind === 'org-member' && await hasTranscript(personMirrorScope(principal.userId), resource.id)) return { role: 'owner' }
    return shares.standingFor(principal, resource)
  } })
  const presence = workspacePresence(server, events)
  if (options.webhookAdmin) registerWebhookAdminHandlers(server, options.webhookAdmin)
  registerSolusApiHandlers(server, { shares, presence, events, workLive, serviceId: settings.serviceId, host: options.host, port: options.port })
  const people = new PersonConnections(() => clients.routableClientIds(), clientId => socket?.principalOf(clientId))
  const { requestListener, routes, solusApiRouter, doors } = buildHttpServer({
    host: options.host, port: options.port(), getPort: options.port, staticDir: options.staticDir, pairingDisabled: () => true, isApiMode: true, requireAuth: () => true,
    solusApi: { ...settings, operations: createWorkspaceOperations(shares) },
    verifyAccessToken: (token) => tokens.verify(token),
    resolveShareSecret: secret => shares.resolveLinkSecret(secret),
    shareLinks: new ShareLinkResolver({ shares, hostRoutes: options.hostRoutes }),
    runner: {
      deliver: (runner, request) => applyRunnerDelivery(runner, request, { shares, webhookAdmin: options.webhookAdmin, onTranscriptChanged: (sessionId, mirrorScope) => {
        const accountId = personOfMirrorScope(mirrorScope)
        // A personal session has no share row here: only its owner's connections hear of it.
        if (accountId) void events.publish(people.of(userKey({ kind: 'account', accountId })), 'session.transcriptChanged', { sessionId })
        else void events.broadcast('session.transcriptChanged', { sessionId })
      } }),
    },
    sessionRepositories: {
      database: db, storage: sessionStorage?.repositories ?? null, code: sessionStorage?.code ?? null, shares,
      async changed(scope, sessionId, facts) {
        const payload = { sessionId, ...facts }
        if (scope.startsWith('person:')) {
          await events.publish(people.of(userKey({ kind: 'account', accountId: scope.slice(7) })), 'session.headChanged', payload)
        } else {
          const organizationId = scope.slice(13)
          const recipients = clients.routableClientIds().filter(clientId => {
            const principal = socket?.principalOf(clientId)
            return principal?.kind === 'org-member' && principal.organizationId === organizationId
          })
          await events.publish(recipients, 'session.headChanged', payload)
        }
      },
    },
  })
  // A client's records go over its socket, with the socket's principal as their authority (docs/api/README.md).
  if (solusApiRouter) server.register('solusApiRequest', ([request], ctx) => answerSocketRequest(solusApiRouter, request, ctx.principal))
  const unsubscribeProjects = onWorkspaceProjectsChanged(() => { void events.broadcast('workspaceProjects.changed', {}) })
  // An organization session's place in the list lives here, not on the machine
  // that ran it: machines rotate and go offline (docs/plans/session-archive.md).
  const unsubscribeSessionStates = onSessionStateChanged((sessionId, state) => { void events.broadcast('session.stateChanged', { sessionId, state }) })
  const unsubscribeSessionViews = publishSessionViewChanges(events, people)
  const unsubscribePersonHistory = publishPersonHistoryChanges(events, people)
  // The home of organization sessions keeps their pull requests fresh: their machines rotate and go offline.
  let prSync: PrSync | null = null
  if (options.accountCredential) {
    useAccountCredentialSource(options.accountCredential)
    prSync = organizationPrSync((change) => { void events.broadcast('pr.changed', change) })
    prSync.start()
  }
  const unsubscribeTasks = onTasksChanged(taskId => {
    // A task's links reach sessions and works: room members are checked again.
    events.forgetRoomAdmissions()
    void events.broadcast('issues.invalidated', taskId ? { issueId: taskId } : {})
  })
  const unsubscribeWorks = onWorksChanged(change => { void events.broadcast('works.changed', change) })
  const unsubscribeWorkDeletes = onWorkDeleted(change => events.prepareBroadcast('works.changed', change))
  const unsubscribeWorkReviews = onWorkReviewsChanged(change => { void events.broadcast('workReviews.changed', change) })
  const unsubscribeNotifications = publishNotificationChanges(events, () => clients.routableClientIds(), clientId => socket?.principalOf(clientId))
  const unsubscribeLiveDeletes = onWorkDeleted(async change => async () => { workLive.forget(change.workId); return 0 })
  const unsubscribeShares = shares.onChanged(change => {
    // Room members are checked again on their next event; live rooms drop or downgrade who lost access.
    events.forgetRoomAdmissions()
    void workLive.revalidate((principal, resource) => shares.roleFor(principal, resource))
    // Who shared it is the host's to record; the principal behind it never goes on the wire.
    const { organizationSharedBy: _sharedBy, ...payload } = change
    void events.broadcast('share.changed', payload)
    // Only a removed or regenerated link ends its guests, as on the host: a role change applies to them live,
    // and the same rows sent again by a runner change nothing (host-sharing.md §4.2 step 6).
    if (!change.guestsRevoked) return
    socket?.disconnectWhere(principal => principal.kind === 'guest' && principal.share.resource.kind === change.resource.kind && principal.share.resource.id === change.resource.id, 'Share access changed')
  })
  let liveClosed = false
  const closeLiveTransport = () => {
    if (liveClosed) return
    liveClosed = true
    socket?.close({ isRestarting: true })
  }
  let closing: Promise<void> | null = null
  return {
    server, requestListener, routes,
    attachLiveTransport(http) {
      if (socket || liveClosed) throw new Error('The live transport is already attached or closed.')
      socket = attachWebSocketTransport(http, server, { clientEvents: clients, requireAuth: true, verifyAccessToken: (token) => tokens.verify(token), doors,
        onClientConnected: ({ clientId }) => {
          const principal = socket?.principalOf(clientId)
          if (principal) presence.connected(clientId, principal)
        },
        onClientDisconnected: ({ clientId }) => { presence.disconnected(clientId); workLive.disconnected(clientId) },
        onClientExpired: ({ clientId }) => presence.expired(clientId),
      })
    },
    closeLiveTransport,
    close() {
      return closing ??= (async () => {
        prSync?.stop(); useAccountCredentialSource(null)
        unsubscribeProjects(); unsubscribeSessionStates(); unsubscribeSessionViews(); unsubscribePersonHistory(); unsubscribeTasks(); unsubscribeWorks(); unsubscribeWorkDeletes(); unsubscribeWorkReviews(); unsubscribeNotifications(); unsubscribeLiveDeletes(); uninstallWorkLive(); unsubscribeShares()
        closeLiveTransport()
        // Disconnected rooms write their bodies in the background; finish before the database closes.
        await workLive.flushAll()
        await workStorageRuntime?.stop()
        await closeDatabase(); closeDb()
      })()
    },
  }
}

/** Storage/API process: the record service on a listener of its own. */
export async function bootSolusApi(options: { host?: string; port?: number; staticDir?: string } = {}) {
  const host = options.host ?? '127.0.0.1'
  let port = options.port ?? DEFAULT_SERVER_PORT
  const service = await createSolusApiService({ host, port: () => port, staticDir: options.staticDir })
  const http = createServer(HTTP_SERVER_TIMEOUTS, service.requestListener)
  service.attachLiveTransport(http)
  const stopListening = () => new Promise<void>(resolve => http.close(() => resolve()))
  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject)
      http.listen(port, host, () => { http.off('error', reject); resolve() })
    })
    port = z.object({ port: z.number() }).parse(http.address()).port
  } catch (error) {
    service.closeLiveTransport(); await stopListening(); await service.close(); throw error
  }
  let stopping: Promise<void> | null = null
  return { host, port, server: service.server, shutdown(): Promise<void> {
    return stopping ??= (async () => {
      service.closeLiveTransport()
      await stopListening()
      await service.close()
    })()
  } }
}

/** Applies the record migrations to the database the environment names, then closes it: the release step before a new service admits traffic. */
export async function migrateSolusApiDatabase(): Promise<void> {
  try {
    await getDatabase().get(sql`SELECT 1 AS ready`)
  } finally {
    await closeDatabase(); closeDb()
  }
}
