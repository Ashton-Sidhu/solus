import { sql } from 'drizzle-orm'
import type { WebhookAdminPort } from '@solus/contracts/webhook-admin'
import { registerWebhookAdminHandlers } from './transport/handlers/webhook-admin-handlers'
import { createServer, type RequestListener, type Server as HttpServer } from 'node:http'
import { workspacePresence } from './transport/solus-api/presence'
import { z } from 'zod'
import { DEFAULT_SERVER_PORT } from '@solus/contracts/types'
import { SOLUS_API_AUDIENCE } from '@solus/contracts/uplink'
import { type HostRoute } from '@solus/contracts/host-routes'
import { getHostId } from './admission/auth'
import { AccessTokenVerifier } from './admission/access-tokens'
import { applyApiMode, apiModeConfig } from './host/api-mode'
import { solusApiSettings } from './host/solus-api-settings'
import { closeDatabase, getDatabase } from './db/database'
import { closeDb } from './db'
import { ShareManager } from './sharing/share-manager'
import { ShareLinkResolver } from './sharing/share-link-resolver'
import { eventResource, eventVisibleTo } from './sharing/event-audience'
import { onTasksChanged } from './data/tasks/task-store'
import { onWorkDeleted, onWorksChanged } from './data/works/work-events'
import { onWorkReviewsChanged } from './data/works/work-reviews'
import { publishNotificationChanges } from './notifications/hub-events'
import { WorkLiveManager } from './work-live/work-live-manager'
import { installWorkLiveBridge } from './data/works/work-live-bridge'
import { startWorkStorage } from './sync/works/work-storage-runtime'
import { sessionRemoteProvider } from './sync/sessions/session-remote-provider'
import { personOfMirrorScope } from './data/sessions/mirror-scope'
import { onPersonalSessionMoved } from './data/sessions/session-move'
import { readVisibleSessionRecord } from './data/sessions/session-records'
import { userKey } from '@solus/contracts/user'
import type { AccessRevocation } from '@solus/contracts/access-revocation'
import { Revocations, revocationNames } from './admission/revocations'
import { actorFor } from './admission/actor'
import { RECORD_READS_DECIDED_IN_QUERY } from './admission/access-policy'
import { SessionRooms } from './transport/solus-api/session-rooms'
import { createWorkspaceOperations } from './data/workspace/service'
import { applyRunnerDelivery } from './sync/runner-intake'
import { SolusServer } from './transport/server'
import { ActingIdentities, useActingIdentities, withHostScope } from './execution/seats/acting-identity'
import { buildHttpServer, HTTP_SERVER_TIMEOUTS } from './transport/http'
import { answerSocketRequest } from './transport/solus-api/router'
import { attachWebSocketTransport } from './transport/websocket'
import { ClientEventRegistry } from './transport/events/client-event-registry'
import { HostEventPublisher } from './transport/events/host-event-publisher'
import { registerSolusApiHandlers, SESSION_READS_DECIDED_IN_QUERY } from './transport/solus-api/service-handlers'
import { onSessionStateChanged } from './data/sessions/session-states'
import { publishSessionViewChanges } from './transport/events/session-view-events'
import { publishPersonHistoryChanges } from './transport/events/person-history-events'
import { PersonConnections } from './transport/events/person-connections'
import { organizationPrSync } from './prs/organization-pr-sync'
import type { PrSync } from './prs/pr-sync'
import { useAccountCredentialSource, type AccountCredentialSource } from './connection-credentials/connection-credentials'
import type { MachineDeletionNotice, ServiceSecretNotice } from '@solus/contracts/notifications'
import { noticeMachineDeletion } from './notifications/machine-notices'
import { noticeServiceSecretRotated } from './notifications/service-notices'

export interface SolusApiService {
  readonly server: SolusServer
  readonly requestListener: RequestListener
  readonly routes: readonly { method: string; path: string }[]
  attachLiveTransport(http: HttpServer): void
  closeLiveTransport(): void
  revokeAccess(revocation: AccessRevocation): void
  noticeMachineDeletion(notice: MachineDeletionNotice): Promise<void>
  noticeServiceSecretRotated(notice: ServiceSecretNotice): Promise<void>
  close(): Promise<void>
}

export interface SolusApiServiceOptions {
  existingDatabase?: boolean
  host: string
  port: () => number
  staticDir?: string
  hostRoutes?: (hostId: string) => Promise<HostRoute[]>
  accountCredential?: AccountCredentialSource
  webhookAdmin?: WebhookAdminPort
}

export function createSolusApiService(options: SolusApiServiceOptions): Promise<SolusApiService> {
  return withHostScope(() => createSolusApiServiceAsHost(options))
}

async function createSolusApiServiceAsHost(options: SolusApiServiceOptions): Promise<SolusApiService> {
  applyApiMode()
  useActingIdentities(new ActingIdentities({
    memberToken: async () => null,
    fetchLogin: async () => { throw new Error('The Solus API reads no GitHub login.') },
    memberHome: () => { throw new Error('The Solus API runs no process for a member.') },
    gitHelper: () => null,
    now: Date.now,
  }))
  const settings = solusApiSettings(true, getHostId())
  const tokens = new AccessTokenVerifier({ ...apiModeConfig(), audience: SOLUS_API_AUDIENCE })
  const revocations = new Revocations()
  const verifyAccessToken = async (token: string) => revocations.admit(await tokens.verify(token))
  const db = getDatabase({ migrate: !options.existingDatabase })
  try {
    await db.get(sql`SELECT 1 AS ready`)
  } catch (error) {
    await closeDatabase(); closeDb(); throw error
  }
  const shares = new ShareManager({ db })
  const server = new SolusServer()
  server.useRoles(new Set(['collaboration']))
  server.useResourceAccess(shares, new Set([...SESSION_READS_DECIDED_IN_QUERY, ...RECORD_READS_DECIDED_IN_QUERY]))
  let socket: ReturnType<typeof attachWebSocketTransport> | undefined
  const sessionRooms = new SessionRooms(clientId => socket?.principalOf(clientId), async (principal, sessionId) => !!await readVisibleSessionRecord(actorFor(principal), sessionId))
  const clients = new ClientEventRegistry(async (clientId, event) => {
    const principal = socket?.principalOf(clientId)
    if (!principal) return false
    const resource = eventResource(event)
    if (resource?.kind === 'session' && event.type !== 'share.changed') return sessionRooms.admits(resource.id, clientId)
    return eventVisibleTo(principal, event, shares)
  })
  const events = new HostEventPublisher(clients)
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
  const presence = workspacePresence(server, events)
  if (options.webhookAdmin) registerWebhookAdminHandlers(server, options.webhookAdmin)
  registerSolusApiHandlers(server, { shares, presence, events, workLive, sessionRooms, serviceId: settings.serviceId, host: options.host, port: options.port })
  const recheckSessionRoom = async (sessionId: string) => {
    for (const clientId of await sessionRooms.recheck(sessionId)) presence.unwatch(clientId, sessionId)
  }
  const people = new PersonConnections(() => clients.routableClientIds(), clientId => socket?.principalOf(clientId))
  const { requestListener, routes, solusApiRouter, doors } = buildHttpServer({
    host: options.host, port: options.port(), getPort: options.port, staticDir: options.staticDir, pairingDisabled: () => true, isApiMode: true, requireAuth: () => true,
    solusApi: { ...settings, operations: createWorkspaceOperations(shares) },
    verifyAccessToken,
    resolveShareSecret: secret => shares.resolveLinkSecret(secret),
    shareLinks: new ShareLinkResolver({ shares, hostRoutes: options.hostRoutes }),
    runner: {
      deliver: (runner, request) => applyRunnerDelivery(runner, request, { shares, webhookAdmin: options.webhookAdmin, onTranscriptChanged: (sessionId, mirrorScope) => {
        const accountId = personOfMirrorScope(mirrorScope)
        if (accountId) void events.publishDecided(people.of(userKey({ kind: 'account', accountId })), 'session.transcriptChanged', { sessionId })
        else void events.broadcast('session.transcriptChanged', { sessionId })
      }, onCloudCopyChanged: (sessionId, accountId) => {
        void events.publishDecided(people.of(userKey({ kind: 'account', accountId })), 'session.cloudCopyChanged', { sessionId })
      } }),
    },
    sessionRepositories: {
      database: db, storage: sessionStorage?.repositories ?? null, code: sessionStorage?.code ?? null, shares,
      async changed(scope, sessionId, facts) {
        const payload = { sessionId, ...facts }
        if (scope.startsWith('person:')) await events.publishDecided(people.of(userKey({ kind: 'account', accountId: scope.slice(7) })), 'session.headChanged', payload)
        else await events.publishDecided(sessionRooms.members(sessionId), 'session.headChanged', payload)
      },
    },
  })
  if (solusApiRouter) server.register('solusApiRequest', ([request], ctx) => answerSocketRequest(solusApiRouter, request, ctx.principal))
  const unsubscribeSessionMoves = onPersonalSessionMoved((sessionId, accountId) => {
    void events.publishDecided(people.of(userKey({ kind: 'account', accountId })), 'session.cloudCopyChanged', { sessionId })
  })
  const unsubscribeSessionStates = onSessionStateChanged((sessionId, state) => { void events.broadcast('session.stateChanged', { sessionId, state }) })
  const unsubscribeSessionViews = publishSessionViewChanges(events, people)
  const unsubscribePersonHistory = publishPersonHistoryChanges(events, people)
  let prSync: PrSync | null = null
  if (options.accountCredential) {
    useAccountCredentialSource(options.accountCredential)
    prSync = organizationPrSync((change) => { void events.broadcast('pr.changed', change) })
    prSync.start()
  }
  const unsubscribeTasks = onTasksChanged(taskId => {
    events.forgetRoomAdmissions()
    void events.broadcast('issues.invalidated', taskId ? { issueId: taskId } : {})
  })
  const unsubscribeWorks = onWorksChanged(change => { void events.broadcast('works.changed', change) })
  const unsubscribeWorkDeletes = onWorkDeleted(change => events.prepareBroadcast('works.changed', change))
  const unsubscribeWorkReviews = onWorkReviewsChanged(change => { void events.broadcast('workReviews.changed', change) })
  const unsubscribeNotifications = publishNotificationChanges(events, () => clients.routableClientIds(), clientId => socket?.principalOf(clientId))
  const unsubscribeLiveDeletes = onWorkDeleted(async change => async () => { workLive.forget(change.workId); return 0 })
  const unsubscribeShares = shares.onChanged(change => {
    events.forgetRoomAdmissions()
    if (change.resource.kind === 'session') void recheckSessionRoom(change.resource.id)
    void workLive.revalidate((principal, resource) => shares.roleFor(principal, resource))
    const { organizationSharedBy: _sharedBy, ...payload } = change
    void events.broadcast('share.changed', payload)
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
      socket = attachWebSocketTransport(http, server, { clientEvents: clients, requireAuth: true, verifyAccessToken, doors,
        onClientConnected: ({ clientId }) => {
          const principal = socket?.principalOf(clientId)
          if (principal) presence.connected(clientId, principal)
        },
        onClientDisconnected: ({ clientId }) => { sessionRooms.forgetClient(clientId); presence.disconnected(clientId); workLive.disconnected(clientId) },
        onClientExpired: ({ clientId }) => presence.expired(clientId),
      })
    },
    closeLiveTransport,
    revokeAccess(revocation) {
      revocations.add(revocation)
      socket?.disconnectWhere(principal => revocationNames(revocation, principal), 'Access revoked')
    },
    noticeMachineDeletion,
    noticeServiceSecretRotated,
    close() {
      return closing ??= (async () => {
        prSync?.stop(); useAccountCredentialSource(null)
        unsubscribeSessionMoves(); unsubscribeSessionStates(); unsubscribeSessionViews(); unsubscribePersonHistory(); unsubscribeTasks(); unsubscribeWorks(); unsubscribeWorkDeletes(); unsubscribeWorkReviews(); unsubscribeNotifications(); unsubscribeLiveDeletes(); uninstallWorkLive(); unsubscribeShares()
        closeLiveTransport()
        await workLive.flushAll()
        await workStorageRuntime?.stop()
        await closeDatabase(); closeDb()
      })()
    },
  }
}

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

export async function migrateSolusApiDatabase(): Promise<void> {
  try {
    await getDatabase().get(sql`SELECT 1 AS ready`)
  } finally {
    await closeDatabase(); closeDb()
  }
}
