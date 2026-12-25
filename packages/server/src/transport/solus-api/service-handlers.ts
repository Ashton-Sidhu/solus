import { readHistoryThroughEntry } from '../../data/sessions/history-through-entry'
import { permissionsFor, RpcAccessError } from '../../admission/access-policy'
import type { RpcMethod } from '@solus/contracts/rpc'
import { wirePrincipalKind } from '../../admission/principal'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import type { HandlerCtx, SolusServer } from '../server'
import type { SessionRooms } from './session-rooms'
import type { ShareManager } from '../../sharing/share-manager'
import type { HostEventPublisher } from '../events/host-event-publisher'
import { registerSharingHandlers } from '../handlers/sharing-handlers'
import { registerTasksHandlers } from '../handlers/tasks-handlers'
import { registerFolioHandlers } from '../handlers/folio-handlers'
import { registerCloudUploadHandlers } from './cloud-uploads'
import { registerWorkReviewHandlers } from '../handlers/work-review-handlers'
import { registerNotificationHubHandlers } from '../handlers/notification-hub-handlers'
import { registerWorkLiveHandlers } from '../handlers/work-live-handlers'
import type { WorkLiveManager } from '../../work-live/work-live-manager'
import { registerCapabilityHandlers } from '../handlers/capability-handlers'
import type { RecordScope } from '../../admission/principal'
import { readVisibleSessionRecord, readVisibleSessionRecords } from '../../data/sessions/session-records'
import { findTranscriptHistory, readTranscript, readTranscriptPage } from '../../data/sessions/transcript-reads'
import { personMirrorScope, readerMirrorScope } from '../../data/sessions/mirror-scope'
import { turnDiffsEndedIn, turnDiffsOfPage } from '../../data/sessions/turn-diffs'
import { HistoryPageManifests } from '../../data/sessions/history-blocks'
import { prepareHistoryPageResponse } from '../../data/sessions/history-page-response'
import { deferSessionToolInputs, selectSessionToolInputs } from '../../data/sessions/session-tool-inputs'
import { MAX_SESSION_TOOL_INPUTS, sessionHistoryPageRequestBaseSchema } from '@solus/contracts/session-history'
import { appVersion } from '../../platform/paths'
import { registerAssetHandlers } from '../handlers/asset-handlers'
import { sessionMetaFromRecord } from '@solus/contracts/session-record-meta'
import { upsertSessionRecord } from '../../data/sessions/session-records'
import { organizationForNew } from '../../admission/principal'
import { activityFor, historyWindow, mergeWindowActivity, pageWindow, readActivityPageCursor, type ActivityWindow } from '../../data/activity/activity'
import { getProvider } from '../../providers/registry'
import { registerAuthHandlers } from '../handlers/auth-handlers'
import { registerPersonHistoryHandlers } from '../handlers/person-history-handlers'

export const SESSION_READS_DECIDED_IN_QUERY: ReadonlySet<RpcMethod> = new Set<RpcMethod>([
  'getSessionInfo', 'describeSession', 'watchSession',
  'loadSession', 'loadSessionPage', 'loadSessionPreview', 'loadSessionToolInputs',
])

async function readableScope(method: RpcMethod, ctx: HandlerCtx, sessionId: string): Promise<RecordScope> {
  const scope = await readerMirrorScope(ctx.actor, sessionId)
  if (scope === null) throw new RpcAccessError(method, ctx.principal.kind, 'This session is not shared with you')
  return scope
}

export function registerSolusApiHandlers(server: SolusServer, deps: {
  presence: { watch(clientId: string, sessionId: string): void; unwatch(clientId: string, sessionId: string): void }
  sessionRooms: Pick<SessionRooms, 'enter'>
  shares: ShareManager; events: HostEventPublisher; workLive: WorkLiveManager; serviceId: string; host: string; port(): number
}): void {
  registerSharingHandlers(server, { shares: deps.shares })
  registerTasksHandlers(server, { attachmentsOnly: true, resources: deps.shares })
  registerFolioHandlers(server, { shares: deps.shares })
  registerCloudUploadHandlers(server, { shares: deps.shares })
  registerWorkReviewHandlers(server, { shares: deps.shares })
  registerNotificationHubHandlers(server, { shares: deps.shares })
  registerWorkLiveHandlers(server, { live: deps.workLive, shares: deps.shares })
  registerAuthHandlers(server)
  registerPersonHistoryHandlers(server, (principal) => principal.kind === 'org-member' ? personMirrorScope(principal.userId) : null)
  registerCapabilityHandlers(server, async () => ({ headless: true, desktopHandlers: false, agents: { claude: false, codex: false, agy: false }, dictation: false,
    platform: process.platform, version: appVersion(), projectCount: 0, agentAuth: { claude: false }, gitAuth: { github: false } }))
  server.register('start', async () => ({ projectPath: '', homePath: '', version: appVersion(), agents: [] }))
  server.register('connectionsGetServerInfo', async (_args, { principal }): Promise<ConnectionsServerInfo> => {
    const info: ConnectionsServerInfo = { host: deps.host, port: deps.port(), allowLan: false,
      hostId: deps.serviceId, routes: [], remoteAccess: 'any', requireAuth: true, trustLocalNetwork: false, hostKind: 'api', roles: ['collaboration'], principal: wirePrincipalKind(principal), permissions: permissionsFor(principal, true) }
    if (principal.kind === 'org-member') Object.assign(info, { userId: principal.userId, organizationId: principal.organizationId, displayName: principal.displayName })
    if (principal.kind === 'guest') {
      const share: NonNullable<ConnectionsServerInfo['share']> = { resource: principal.share.resource, role: principal.share.role }
      if (principal.share.actions) share.actions = principal.share.actions
      Object.assign(info, { userId: principal.accountUserId, organizationId: principal.organizationId, displayName: principal.displayName, share })
    }
    return info
  })
  server.register('providerRepositories', async ([providerId]) => {
    const provider = getProvider(providerId)
    if (!provider) throw new Error(`No ${providerId} provider is available on this host.`)
    return provider.review.listRepositories()
  })
  registerAssetHandlers(server)
  server.register('sessionRecordUpsert', ([record], ctx) => {
    const organizationId = organizationForNew(ctx.principal)
    return ctx.principal.kind === 'runner'
      ? upsertSessionRecord(organizationId, { ...record, runnerHostId: ctx.principal.hostId }, { organizationId, ownerKey: ctx.principal.ownerUserId })
      : upsertSessionRecord(organizationId, record)
  })
  server.register('getSessionInfo', async ([sessionId], ctx) => {
    const record = await readVisibleSessionRecord(ctx.actor, sessionId)
    return record ? sessionMetaFromRecord(record) : null
  })
  server.register('getSessionInfos', async ([sessionIds], ctx) => {
    const records = await readVisibleSessionRecords(ctx.actor, sessionIds)
    return sessionIds.map((sessionId) => {
      const record = records.get(sessionId)
      return record ? sessionMetaFromRecord(record) : null
    })
  })
  server.register('describeSession', async ([sessionId], ctx) => {
    const record = await readVisibleSessionRecord(ctx.actor, sessionId)
    return { lineage: null, meta: record ? sessionMetaFromRecord(record) : null }
  })
  server.register('loadSessionPreview', async ([sessionId], ctx) => {
    const messages = await readTranscript(await readableScope('loadSessionPreview', ctx, sessionId), sessionId)
    return { head: messages.slice(0, 5), tail: messages.slice(5).slice(-5), totalMessages: messages.length }
  })
  const sessionActivity = (scope: RecordScope, sessionId: string, window: ActivityWindow) => activityFor(scope, { kind: 'session', id: sessionId }, { window })
  server.register('loadSession', async ([sessionId, _path, _context, _provider, limit, options], ctx) => {
    const scope = await readableScope('loadSession', ctx, sessionId)
    deps.sessionRooms.enter(sessionId, ctx.clientId)
    const history = await readTranscript(scope, sessionId, limit)
    const messages = mergeWindowActivity(history, await sessionActivity(scope, sessionId, historyWindow(history, !!limit)), !!limit)
    return options?.deferToolInputs ? deferSessionToolInputs(messages) : messages
  })
  const manifests = new HistoryPageManifests()
  server.register('loadSessionPage', async ([input], ctx) => {
    const request = sessionHistoryPageRequestBaseSchema.parse(input)
    const cursor = readActivityPageCursor(request.before)
    const scope = await readableScope('loadSessionPage', ctx, request.sessionId)
    deps.sessionRooms.enter(request.sessionId, ctx.clientId)
    const find = request.find && await findTranscriptHistory(scope, request.sessionId, request.find, cursor.before)
    if (find?.kind === 'hits') return { messages: [], before: null, findHits: find.hits }
    if (find?.kind === 'missing') return { messages: [], before: null, findWindow: null }
    const page = find?.page ?? await readHistoryThroughEntry(
      before => readTranscriptPage(scope, request.sessionId, request.turnLimit, before), cursor.before, request.throughEntryId, request.compactTurns,
    )
    const until = find?.until ?? cursor.at
    const [turnDiffs, activity] = await Promise.all([
      find ? turnDiffsEndedIn(scope, request.sessionId, { from: page.messages[0].timestamp, until: Number.isFinite(until) ? until : undefined })
        : turnDiffsOfPage(scope, request.sessionId, page, cursor.before),
      sessionActivity(scope, request.sessionId, pageWindow(page, until)),
    ])
    const { result } = await prepareHistoryPageResponse({
      manifests,
      providerKey: 'mirror',
      request: find ? { ...request, knownHistoryBlocks: undefined } : request,
      cursorAt: until,
      source: { ...page, turnDiffs },
      activity,
    })
    return find ? { ...result, findWindow: find.window, findAnchorId: find.anchorId } : result
  })
  server.register('loadSessionToolInputs', async ([request], ctx) => {
    if (request.keys.length > MAX_SESSION_TOOL_INPUTS || request.keys.some(key => !/^[a-f0-9]{64}$/.test(key))) throw new Error('Invalid session tool input keys')
    return selectSessionToolInputs(await readTranscript(await readableScope('loadSessionToolInputs', ctx, request.sessionId), request.sessionId), request.keys)
  })
  server.register('watchSession', async ([{ sessionId, afterEvent }], ctx) => {
    const record = await readVisibleSessionRecord(ctx.actor, sessionId)
    if (!record) throw new Error('Session not found')
    if (afterEvent !== undefined) return { resumed: false }
    deps.presence.watch(ctx.clientId, record.sessionId)
    return {}
  })
  server.register('unwatchSession', async ([sessionId], ctx) => { deps.presence.unwatch(ctx.clientId, sessionId) })
}
