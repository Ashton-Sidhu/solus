import { z } from 'zod'
import { HistoryPageManifests } from '../../data/sessions/history-blocks'
import { prepareHistoryPageResponse } from '../../data/sessions/history-page-response'
import type { SessionRuntime } from '../../execution/session-runtime'
import { isResponseForkCursor, needsResponseFork, readResponseForkPage, savedResponseFork } from '../../execution/sessions/response-fork'
import { readSessionExecution } from '../../data/sessions/session-executions'
import { readSessionTree } from '../../data/sessions/session-digests'
import { sessionTreeRelations } from '../../data/sessions/session-tree-relations'
import { hostStarterOf } from '@solus/contracts/session-starter'
import { agentIdSchema, type AgentId, type ExchangeProgress, type IpcContext, type SessionMeta, type SessionRecord } from '@solus/contracts/types'
import { loadAnnotations, saveAnnotations, toggleBookmarkAnnotations } from '../../plans/annotations'
import { listRecentProjects, trackRecentProject } from '../../recent-projects'
import { addMemberProject } from '../../project-config/projects-manifest'
import { formContainerProjects } from '../../execution/sessions/session-project-formation'
import { createLogger, isDebugEnabled } from '../../logger'
import { recordOtelDuration } from '../../otel'
import type { HandlerCtx, SolusServer } from '../server'
import { organizationForNew, recordScopeOf } from '../../admission/principal'
import { attributionOf } from '../../admission/actor'
import { assertRpcAccess, type ResourceAccess } from '../../admission/access-policy'
import { stampComments } from '../../annotations/stored-comments'
import { notifyAnnotationsChanged } from '../../annotations/annotation-events'
import { getSessionMessageWindow, setSessionBranch } from '../../db/session-indexer'
import { sessionMetaFromRecord } from '@solus/contracts/session-record-meta'
import { machineSessionHome } from '../../data/sessions/session-identity'
import { getSessionRecord, organizationOfSession, readVisibleSessionRecords, upsertSessionRecord } from '../../data/sessions/session-records'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { seesWholeScope } from '../../data/links/visible-links'
import { readSessionStorage } from '../../data/sessions/session-storage'
import { findTranscriptHistory, readTranscript, readTranscriptPage, readTranscriptMessageWindow } from '../../data/sessions/transcript-reads'
import { isApiMode } from '../../host/api-mode'
import { projectsVisibleTo } from './setup-handlers'
import { generateSessionMetadata } from '../../execution/sessions/session-title'
import { ensureBackgroundSessionTitle } from '../../execution/sessions/background-session-title'
import { renameSession } from '../../execution/sessions/session-rename'
import { sessionExecutionPreferences } from '../../data/sessions/session-states'
import { actingPreferences } from '../../execution/person-settings'
import { emitSessionTasksChanged } from '../../data/tasks/task-sessions'
import type { HostEventPublisher } from '../events/host-event-publisher'
import { artifactLayoutStore, versionLayoutId } from '../../data/works/artifact-layout'
import { replyVisualLayout } from '../../data/works/reply-visuals'
import { readHistoryThroughEntry } from '../../data/sessions/history-through-entry'
import { readHistoryFind } from '../../data/sessions/history-find'
import { projectSessionHistory, serializedBytes, withExchangeProgress } from '../../data/sessions/result-projection'
import { storePromptImages } from '../../data/assets/transcript-images'
import { deferSessionToolInputs, selectSessionToolInputs } from '../../data/sessions/session-tool-inputs'
import type { HistoryReadProfile } from '../../execution/sessions/session-history'
import { MAX_SESSION_TOOL_INPUTS, sessionHistoryPageRequestSchema, type ProviderHistoryPage, type SessionHistoryPage, type SessionHistoryPageRequest, type SessionLoadMessage, type WireSessionLoadMessage } from '@solus/contracts/session-history'
import { activityFor, historyWindow, mergeWindowActivity, pageWindow, readActivityPageCursor, type ActivityWindow } from '../../data/activity/activity'

const log = createLogger('main', 'history-handlers')
const MAX_REPLY_VISUAL_BYTES = 2 * 1024 * 1024

type OpeningRequest = Pick<SessionHistoryPageRequest, 'sessionId' | 'before' | 'throughEntryId' | 'openSession' | 'find'>

function projectHostPage(source: ProviderHistoryPage, profile: { promptImagesMs: number; projectionMs: number }): ProviderHistoryPage & { messages: WireSessionLoadMessage[] } {
  const startedAt = performance.now()
  const stored = storePromptImages(source.messages)
  const storedAt = performance.now()
  const messages = projectSessionHistory(stored)
  profile.promptImagesMs += storedAt - startedAt
  profile.projectionMs += performance.now() - storedAt
  return { ...source, messages }
}

export interface HistoryDeps {
  sessionRuntime: SessionRuntime
  events: HostEventPublisher
  agentIdFromContext(ctx?: IpcContext): AgentId
  exchangeProgress(exchangeId: string): ExchangeProgress | undefined
  resources: ResourceAccess
}

export function registerHistoryHandlers(server: SolusServer, deps: HistoryDeps): void {
  const { sessionRuntime, events, agentIdFromContext, exchangeProgress, resources } = deps
  async function forkHistory(
    handlerCtx: HandlerCtx, sessionId: string, turnLimit: number, before?: string,
  ): Promise<ProviderHistoryPage | null> {
    if (isApiMode() || (!needsResponseFork(sessionId) && !isResponseForkCursor(before))) return null
    const record = await getSessionRecord(recordScopeOf(handlerCtx.principal), sessionId)
    const fork = savedResponseFork(record)
    if (!record || !fork) return null
    if (!await server.handle('getSessionInfo', [fork.historySessionId ?? fork.sourceSessionId], handlerCtx)) {
      throw new Error('The fork source is no longer available.')
    }
    return readResponseForkPage(sessionRuntime, { sessionId, provider: record.provider, cwd: record.cwd, turnLimit, before, ...fork })
  }

  const historyOf = async (handlerCtx: HandlerCtx, agentId: AgentId, sessionId: string, projectPath?: string, limit?: number): Promise<WireSessionLoadMessage[]> => {
    if (isApiMode()) return readTranscript(recordScopeOf(handlerCtx.principal), sessionId, limit)
    let page = await forkHistory(handlerCtx, sessionId, 20)
    if (!page) return projectSessionHistory(storePromptImages(await sessionRuntime.history.loadSession(agentId, sessionId, projectPath, limit)))
    const pages: SessionLoadMessage[][] = []
    let rows = 0
    do {
      pages.push(page.messages)
      rows += page.messages.length
      if (!page.before || (limit && rows >= limit)) break
      page = await forkHistory(handlerCtx, sessionId, 20, page.before)
    } while (page)
    const messages = pages.reverse().flat()
    return projectSessionHistory(storePromptImages(limit ? messages.slice(-limit) : messages))
  }
  const sessionActivityOf = (handlerCtx: HandlerCtx, sessionId: string, window: ActivityWindow) =>
    activityFor(recordScopeOf(handlerCtx.principal), { kind: 'session', id: sessionId }, { window })
  const withRecord = async (sessionId: string, meta: SessionMeta | null, record: SessionRecord | null): Promise<SessionMeta | null> => {
    if (!meta) meta = record ? sessionMetaFromRecord(record) : null
    if (!meta) return null
    const storage = !isApiMode() ? readSessionStorage(sessionId) : null
    if (!isApiMode()) meta = { ...meta, head: storage?.head ?? null, syncedTurn: storage?.turnCount ?? 0, pushRefused: !!storage?.pushRefusedHead }
    if (!record) return meta
    const execution = await readSessionExecution(record.organizationId, sessionId, '')
    const described: SessionMeta = { ...meta, organizationId: record.organizationId, publication: record.publication, execution: execution ?? undefined }
    if (!described.startedBy && record.startedBy) described.startedBy = record.startedBy
    return described
  }
  const sessionInfoOf = async (handlerCtx: HandlerCtx, sessionId: string): Promise<SessionMeta | null> =>
    withRecord(sessionId, await sessionRuntime.history.getSessionInfo(sessionId), await getSessionRecord(recordScopeOf(handlerCtx.principal), sessionId))

  server.register('sessionTree', async (args, ctx) => {
    const [sessionId, includeRelations] = args
    const tree = await readSessionTree(ctx.actor, sessionId)
    if (tree.nodes.length === 0) await assertRpcAccess('sessionTree', ctx.principal, [sessionId], resources)
    if (includeRelations !== true) return tree
    const root = tree.nodes[0]?.record
    if (!root || root.sessionId !== sessionId) return tree
    const links = await sessionTreeRelations(ctx.actor, root)
    const origin = hostStarterOf(root.startedBy)
    if (origin && origin.sessionId !== sessionId && !links.some((link) => link.sessionId === origin.sessionId)) {
      links.unshift({
        kind: 'parent', sessionId: origin.sessionId, title: origin.hostLabel,
        runnerHostId: null, hostLabel: origin.hostLabel,
      })
    }
    return { ...tree, relations: links }
  })


  server.register('sessionRecordUpsert', async (args, ctx) => {
    const [record] = args
    const organizationId = organizationForNew(ctx.principal)
    return ctx.principal.kind === 'runner'
      ? upsertSessionRecord(organizationId, { ...record, runnerHostId: ctx.principal.hostId }, { organizationId, ownerKey: ctx.principal.ownerUserId })
      : upsertSessionRecord(organizationId, record)
  })

  server.register('listRecentProjects', async (_args, ctx) => {
    const t0 = Date.now()
    try {
      const projects = projectsVisibleTo(ctx.principal, await listRecentProjects())
      recordOtelDuration('list_recent_projects', Date.now() - t0, { count: projects.length })
      return projects
    } catch (err) {
      log.error('list_recent_projects_failed', { error: String(err) })
      return []
    }
  })

  server.register('trackRecentProject', async (args, ctx) => {
    const [path] = args
    try {
      const { principal } = ctx
      if (principal?.kind === 'org-member' && projectsVisibleTo(principal, [{ path }]).length === 0) addMemberProject(principal.userId, path)
      await trackRecentProject(path)
      if (path && path !== '~') await formContainerProjects(path, ctx.actor)
    } catch (err) {
      log.error('track_recent_project_failed', { error: String(err), path })
    }
  })

  server.register('loadSession', async (args, handlerCtx) => {
    const [sessionId, projectPath, ctx, provider, limit, options] = args
    const agentId = provider ?? agentIdFromContext(ctx)
    log.info('rpc_load_session', { sessionId, projectPath, limit })
    try {
      const history = await historyOf(handlerCtx, agentId, sessionId, projectPath, limit)
      const messages = mergeWindowActivity(history, await sessionActivityOf(handlerCtx, sessionId, historyWindow(history, !!limit)), !!limit)
      if (isDebugEnabled()) {
        let totalBytes = 0
        for (const message of messages) {
          const bytes = serializedBytes(message)
          totalBytes += bytes
          const details = {
            sessionId,
            eventType: message.role,
            bytes,
          }
          if (message.toolName) Object.assign(details, { toolName: message.toolName })
          log.debug('session_event_bytes', details)
        }
        log.debug('session_load_bytes', { sessionId, bytes: totalBytes, messageCount: messages.length })
      }
      const current = withExchangeProgress(messages, exchangeProgress)
      return options?.deferToolInputs ? deferSessionToolInputs(current) : current
    } catch (err) {
      log.error('load_session_failed', { error: String(err), sessionId, projectPath })
      return []
    }
  })

  const openSessionBesidePage = (request: OpeningRequest, mirrored: boolean, handlerCtx: HandlerCtx) => {
    if (!request.openSession || request.before || request.throughEntryId || request.find || mirrored) return null
    const { sessionId } = request
    const description = server.handle('describeSession', [sessionId], handlerCtx)
    const watchedAt = Date.now()
    const watch = server.handle('watchSession', [{ sessionId, attachRuntime: true }], handlerCtx)
    void description.catch(() => {})
    void watch.catch(() => {})
    return {
      runningTurnStartedAt: async (): Promise<number | null> => {
        const watched = await watch
        if (watched.runningTurnStartedAt !== undefined) return watched.runningTurnStartedAt
        const startedAt = sessionRuntime.runningTurnStartedAt(sessionId)
        return startedAt !== undefined && startedAt >= watchedAt ? startedAt : null
      },
      complete: async (page: SessionHistoryPage): Promise<SessionHistoryPage> => {
        const [openingDescription, resumedWatch] = await Promise.all([description, watch])
        return { ...page, openingDescription, resumedWatch }
      },
      abandon: async (): Promise<void> => {
        if (!await watch.then(() => true, () => false)) return
        await server.handle('unwatchSession', [sessionId], handlerCtx).catch(() => {})
      },
    }
  }

  const manifests = new HistoryPageManifests()
  server.register('loadSessionPage', async ([input], handlerCtx) => {
    const startedAt = Date.now()
    const request = sessionHistoryPageRequestSchema.parse(input)
    const mirrored = isApiMode()
    const readsLocalImages = !!request.replyLayout && !mirrored
      && await assertRpcAccess('assetCreateUrl', handlerCtx.principal).then(() => true, () => false)
    const opening = openSessionBesidePage(request, mirrored, handlerCtx)
    const finishPage = (page: SessionHistoryPage) => opening ? opening.complete(page) : Promise.resolve(page)
    const turnLeftOut = opening ? opening.runningTurnStartedAt() : undefined
    void turnLeftOut?.catch(() => {})
    const readPage = async (): Promise<SessionHistoryPage> => {
      const profileStartedAt = performance.now()
      const cursor = readActivityPageCursor(request.before)
      const readProfile: HistoryReadProfile = { lineageMs: 0, providerMs: 0, sendersMs: 0 }
      let runningTurnStartedAt: number | undefined
      const scope = recordScopeOf(handlerCtx.principal)
      const read = async (before: string | undefined, turnLimit = request.turnLimit) => {
        if (mirrored) return readTranscriptPage(scope, request.sessionId, turnLimit, before)
        const page = await forkHistory(handlerCtx, request.sessionId, turnLimit, before)
          ?? await sessionRuntime.history.loadSessionPage({ ...request, before, turnLimit }, readProfile, turnLeftOut)
        runningTurnStartedAt ??= page.runningTurnStartedAt
        return page
      }
      const readFind = async (find: NonNullable<SessionHistoryPageRequest['find']>) => {
        if (mirrored) return findTranscriptHistory(scope, request.sessionId, find, cursor.before)
        const forked = needsResponseFork(request.sessionId)
        const direct = forked ? undefined : await sessionRuntime.history.findSessionHistory(request, find, cursor.before)
        return direct ?? readHistoryFind(
          request.sessionId, find,
          () => forked ? historyOf(handlerCtx, request.provider, request.sessionId, request.projectPath)
            : sessionRuntime.history.loadSession(request.provider, request.sessionId, request.projectPath),
          () => cursor.before === undefined ? Promise.resolve({ messages: [] }) : read(cursor.before, 1),
        )
      }
      const find = request.find && await readFind(request.find)
      if (find?.kind === 'hits') return { messages: [], before: null, findHits: find.hits }
      if (find?.kind === 'missing') return { messages: [], before: null, findWindow: null }
      if (find?.kind === 'window' && find.page.messages.length === 0) return { messages: [], before: null, findWindow: find.window }
      const source = find?.page ?? await readHistoryThroughEntry(read, cursor.before, request.throughEntryId, request.compactTurns)
      const until = find?.until ?? cursor.at
      const withRunningTurn = (page: SessionHistoryPage): SessionHistoryPage => runningTurnStartedAt === undefined ? page : { ...page, runningTurnStartedAt }
      const historyReadyAt = performance.now()
      const activity = await sessionActivityOf(handlerCtx, request.sessionId, pageWindow(source, until))
      const activityReadAt = performance.now()
      const prepared = await prepareHistoryPageResponse({
        manifests,
        providerKey: mirrored ? 'mirror' : request.provider,
        request: find ? { ...request, knownHistoryBlocks: undefined } : request,
        cursorAt: until,
        source,
        activity,
        projectSource: mirrored ? undefined : projectHostPage,
        exchangeProgress,
        localImages: readsLocalImages ? { projectPath: request.projectPath } : undefined,
      })
      const { result, fromManifest, timings } = prepared
      recordOtelDuration('load_session_page', Date.now() - startedAt, { provider: request.provider, count: result.messages.length })
      if (!fromManifest) {
        log.info('session_history_page_loaded', {
          sessionId: request.sessionId, provider: request.provider, messageCount: result.messages.length,
          olderPage: !!request.before, hasMore: result.before !== null, durationMs: Date.now() - startedAt,
        })
        const preparedAt = performance.now()
        const bytes = isDebugEnabled() ? serializedBytes(result) : undefined
        log.info('session_history_response_profile', {
          sessionId: request.sessionId, provider: request.provider, olderPage: !!request.before,
          messageCount: result.messages.length, bytes,
          historyMs: historyReadyAt - profileStartedAt,
          ...readProfile,
          activityReadMs: activityReadAt - historyReadyAt,
          ...timings,
          sizeMeasurementMs: performance.now() - preparedAt,
          durationMs: preparedAt - profileStartedAt,
        })
      }
      return finishPage(find ? { ...result, findWindow: find.window, findAnchorId: find.anchorId } : withRunningTurn(result))
    }
    try {
      return await readPage()
    } catch (error) {
      await opening?.abandon()
      throw error
    }
  })

  server.register('loadSessionSubagent', async ([input]) => {
    const request = z.object({
      sessionId: z.string().min(1).max(200),
      toolId: z.string().min(1).max(512),
      provider: agentIdSchema,
      projectPath: z.string().max(16384).optional(),
      before: z.string().max(16384).optional(),
    }).strict().parse(input)
    if (isApiMode()) throw new Error('Connect to the session host to read provider child history.')
    const page = await sessionRuntime.history.loadSessionSubagent(request)
    return {
      messages: deferSessionToolInputs(projectSessionHistory(storePromptImages(page.messages))),
      before: page.before,
    }
  })

  server.register('loadSessionToolInputs', async ([request], handlerCtx) => {
    if (!request.keys.length) return []
    if (request.keys.length > MAX_SESSION_TOOL_INPUTS || request.keys.some((key) => !/^[a-f0-9]{64}$/.test(key))) {
      throw new Error('Invalid session tool input keys')
    }
    const messages = await historyOf(handlerCtx, request.provider, request.sessionId, request.projectPath)
    return selectSessionToolInputs(messages, request.keys)
  })

  server.register('artifactFrameHeightReport', async ([input]) => {
    const size = {
      sessionId: z.string().min(1).max(200),
      width: z.number().int().min(120).max(4096),
      height: z.number().int().min(1).max(20_000),
    }
    const report = z.union([
      z.strictObject({ ...size, attachmentId: z.string().regex(/^[a-f0-9]{64}$/) }),
      z.strictObject({ ...size, workId: z.string().min(1).max(200), contentVersion: z.number().int().positive() }),
    ]).parse(input)
    const layoutId = 'attachmentId' in report ? report.attachmentId : versionLayoutId(report.workId, report.contentVersion)
    await artifactLayoutStore.recordFrameHeight(layoutId, report.width, report.height)
  })

  server.register('loadReplyVisualLayout', async ([input]) => {
    const request = z.strictObject({
      sessionId: z.string().min(1).max(200),
      reply: z.string().max(MAX_REPLY_VISUAL_BYTES),
    }).parse(input)
    return await replyVisualLayout(request.reply) ?? null
  })

  server.register('loadSessionPreview', async (args) => {
    const [sessionId, projectPath, ctx, provider] = args
    const agentId = provider ?? agentIdFromContext(ctx)
    log.info('rpc_load_session_preview', { sessionId, projectPath })
    try {
      return await sessionRuntime.history.loadSessionPreview(agentId, sessionId, projectPath)
    } catch (err) {
      log.error('load_session_preview_failed', { error: String(err), sessionId, projectPath })
      return { head: [], tail: [], totalMessages: 0 }
    }
  })

  server.register('loadSessionMessageWindow', async (args, ctx) => {
    const [request] = args
    try {
      return isApiMode()
        ? await readTranscriptMessageWindow(recordScopeOf(ctx.principal), request)
        : getSessionMessageWindow(request.sessionId, request.messageId, request.radius, request.target)
    } catch (err) {
      log.error('load_session_message_window_failed', { error: String(err), sessionId: request.sessionId })
      return { messages: [], hiddenBefore: 0, hiddenAfter: 0 }
    }
  })

  server.register('getSessionInfo', async (args, handlerCtx) => {
    const [sessionId] = args
    try {
      return await sessionInfoOf(handlerCtx, sessionId)
    } catch (err) {
      log.error('get_session_info_failed', { error: String(err), sessionId })
      return null
    }
  })

  server.register('getSessionInfos', async (args, handlerCtx) => {
    const [sessionIds] = args
    const records = await readVisibleSessionRecords(handlerCtx.actor, sessionIds)
    const readsUnrecorded = seesWholeScope(handlerCtx.actor)
    return Promise.all(sessionIds.map(async (sessionId) => {
      const record = records.get(sessionId) ?? null
      if (!record && !readsUnrecorded) return null
      try {
        return await withRecord(sessionId, await sessionRuntime.history.getSessionInfo(sessionId), record)
      } catch (err) {
        log.error('get_session_info_failed', { error: String(err), sessionId })
        return null
      }
    }))
  })

  server.register('describeSession', async (args, handlerCtx) => {
    const [sessionId] = args
    try {
      const description = await sessionRuntime.history.describeSession(sessionId)
      return { ...description, meta: await withRecord(sessionId, description.meta, await getSessionRecord(recordScopeOf(handlerCtx.principal), sessionId)) }
    } catch (err) {
      log.error('describe_session_failed', { error: String(err), sessionId })
      return { lineage: null, meta: null }
    }
  })

  server.register('generateSessionMetadata', async (args, ctx) => {
    const [promptText, cwd, context] = args
    const organizationId = context?.sessionId
      ? (await getSessionRecord(recordScopeOf(ctx.principal), context.sessionId))?.organizationId ?? machineSessionHome().organizationId
      : LOCAL_ORGANIZATION_ID
    return generateSessionMetadata(sessionRuntime, promptText, cwd, context, (provider) => sessionRuntime.seatForTurn(ctx.actor, provider), organizationId, actingPreferences(organizationId))
  })

  server.register('ensureBackgroundSessionTitle', async (args, ctx) => {
    const [sessionId] = args
    return ensureBackgroundSessionTitle(sessionRuntime, events, {
      sessionId,
      preferences: await sessionExecutionPreferences(sessionId) ?? actingPreferences(await organizationOfSession(sessionId)),
      actor: ctx.actor,
    })
  })

  server.register('setSessionTitle', async (args, ctx) => {
    const [sessionId, title, source = 'manual', generatedDescription, publishEvent = true] = args
    await renameSession(sessionRuntime, events, {
      sessionId, title, source, generatedDescription, publishEvent, actor: ctx.actor, scope: recordScopeOf(ctx.principal),
    })
  })

  server.register('setSessionBranch', async (args, ctx) => {
    const [sessionId, branch] = args
    setSessionBranch(sessionId, branch)
    await emitSessionTasksChanged(recordScopeOf(ctx.principal), sessionId)
  })

  server.register('listPlans', async (args, handlerCtx) => {
    const [projectPath, allProjects] = args
    log.info('rpc_list_plans', { projectPath, allProjects: !!allProjects })
    const t0 = Date.now()
    try {
      const plans = await sessionRuntime.history.listPlansForProviders(handlerCtx.actor, sessionRuntime.getBackendIds(), projectPath, !!allProjects)
      recordOtelDuration('list_plans', Date.now() - t0, { count: plans.length, allProjects: !!allProjects })
      return plans
    } catch (err) {
      log.error('list_plans_failed', { error: String(err), projectPath })
      return []
    }
  })

  server.register('loadPlanContent', async (args) => {
    const [sessionId, projectPath, planToolUseId, ctx, provider] = args
    const agentId = provider ?? agentIdFromContext(ctx)
    log.info('rpc_load_plan_content', { sessionId, planToolUseId })
    const t0 = Date.now()
    try {
      const content = await sessionRuntime.history.loadPlanContent(agentId, sessionId, projectPath, planToolUseId)
      recordOtelDuration('load_plan_content', Date.now() - t0, { sessionId, planToolUseId })
      return content
    } catch (err) {
      log.error('load_plan_content_failed', { error: String(err), sessionId, planToolUseId })
      return null
    }
  })

  server.register('loadPlanAnnotations', async (args, ctx) => {
    const [sessionId, planToolUseId] = args
    try {
      return await loadAnnotations(recordScopeOf(ctx.principal), sessionId, planToolUseId)
    } catch (err) {
      log.error('load_plan_annotations_failed', { error: String(err), sessionId, planToolUseId })
      return null
    }
  })

  server.register('savePlanAnnotations', async (args, ctx) => {
    const [annotations] = args
    try {
      const by = attributionOf(ctx.actor)
      await saveAnnotations(recordScopeOf(ctx.principal), { ...annotations, comments: stampComments(annotations.comments, by) }, by)
      sessionRuntime.history.invalidatePlanCaches(annotations.sessionId)
      notifyAnnotationsChanged({ kind: 'plan', targetId: `${annotations.sessionId}__${annotations.planToolUseId}` })
      return { ok: true }
    } catch (err) {
      log.error('save_plan_annotations_failed', { error: String(err), sessionId: annotations.sessionId })
      return { ok: false }
    }
  })

  server.register('toggleBookmarkPlan', async (args, ctx) => {
    const [sessionId, projectPath, cwd, planToolUseId, title] = args
    const merged = await toggleBookmarkAnnotations(recordScopeOf(ctx.principal), sessionId, projectPath, cwd, planToolUseId, title)
    sessionRuntime.history.invalidatePlanCaches(sessionId)
    return merged
  })
}
