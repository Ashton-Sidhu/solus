import { isArtifactRenderTool } from '@solus/contracts/agent-tools'
import { stripSessionReferenceContext } from '@solus/contracts/injected-context'
import { measureOpenStep } from '../../lib/mount-timing'
import { INITIAL_HISTORY_TURNS, sessionHistoryReader } from '@solus/client-core/session-history-page'
import type { AgentId, AutomationTrigger, IpcContext, Message, NormalizedEvent, PermissionRequest, QueuedPromptSnapshot, QuestionRequest, Session, SessionProgress } from '@solus/contracts/types'
import { z } from 'zod'
import { encodePathAsFolder } from '@solus/contracts/types'
import type { SessionHistoryPage, WireSessionLoadMessage } from '@solus/contracts/session-history'
import type { Activity } from '@solus/contracts/activity'
import { uuid } from '@solus/contracts/uuid'
import { workUpdateFromHistory, loadArtifactFileBodies, worksArtifactHtmlSources } from './artifact-history'
import { imageRefAttachments, isAgentNotice, splitSentAttachments, nextMsgId, progressFromMessages, toPermissionRequest, toQuestionRequest, recoverQuestionRemarks } from './session.utils'
import { TranscriptAgentConversations, isAgentConversationTool } from './agent-conversation-cards'
import type { WorkspaceContext } from './workspace.context.svelte'
import type { SurfaceContext } from '../app/surface-context.svelte'
import { serverConnections } from '@solus/client-core/server-connections'
import { showsActivity } from '../../components/activity/lib/activity-line'
import { foldWorktreeOfferDecision } from '../../components/conversation/lib/worktree-offer'
import { isAbsoluteHostPath, joinHostPath } from '@solus/contracts/host-path'



function isCreateWorkTool(name: string | undefined): boolean {
  return !!name && name.endsWith('create_work')
}


function isCodexImageGenerationTool(name: string | undefined): boolean {
  return name === 'ImageGeneration'
}

const automationActionSchema = z.object({ action: z.string().optional() })

function isAutomationSaveTool(name: string | undefined, toolInput: string | undefined): boolean {
  if (!name) return false
  if (name.endsWith('create_automation') || name.endsWith('update_automation')) return true
  if (!name.endsWith('manage_automations')) return false
  try {
    const { action } = automationActionSchema.parse(JSON.parse(toolInput || '{}'))
    return action === 'create' || action === 'update'
  } catch {
    return false
  }
}

function resolveSavedAutomation(
  ctx: SurfaceContext,
  input: { automation_id?: string; name?: string },
  claimed: Set<string>,
): { automationId: string; name: string; trigger: AutomationTrigger; enabled: boolean } | undefined {
  const items = ctx.automationsStore.items
  let found = input.automation_id ? items.find((a) => a.id === input.automation_id) : undefined
  if (!found && input.name) found = items.find((a) => a.name === input.name && !claimed.has(a.id))
  if (!found) return undefined
  claimed.add(found.id)
  return { automationId: found.id, name: found.name, trigger: found.trigger, enabled: found.enabled }
}

function resolveCreatedWork(ctx: SurfaceContext, title: string, sessionId: string, claimed: Set<string>): string {
  const works = Object.values(ctx.worksStore.works)
  const bySessionAndTitle = works.find(
    (w) => w.title === title && !claimed.has(w.id) && (w.sessionIds?.includes(sessionId) || w.sessionId === sessionId),
  )
  if (bySessionAndTitle) { claimed.add(bySessionAndTitle.id); return bySessionAndTitle.id }
  const byTitle = works.find((w) => w.title === title && !claimed.has(w.id))
  if (byTitle) { claimed.add(byTitle.id); return byTitle.id }
  return ''
}

export interface SessionTranscriptLoadArgs {
  sessionId: string
  loadPath: string
  displayCwd: string
  provider: AgentId
  ctx: IpcContext
  turnLimit?: number
  history?: Promise<WireSessionLoadMessage[] | SessionHistoryPage>
  before?: string
  pendingMessages?: WireSessionLoadMessage[]
  shouldApply?: () => boolean
  serverId?: string
}

interface SessionTranscriptLoadResult {
  messages: Message[]
  planIds: string[]
  progress: SessionProgress | null
  truncated: boolean
  before?: string | null
  pendingMessages?: WireSessionLoadMessage[]
  endsInRefusedLogin?: boolean
}


const createWorkInputSchema = z.object({
  title: z.string().optional(),
  doc_type: z.enum(['doc', 'slides']).optional().catch(undefined),
})

const automationInputSchema = z.object({
  automation_id: z.string().optional(),
  name: z.string().optional(),
})

const artifactInputSchema = z.object({
  kind: z.enum(['image', 'html']).optional().catch(undefined),
  html: z.string().optional(),
  html_path: z.string().optional(),
  title: z.string().optional().catch(undefined),
  path: z.string().optional(),
  preview: z.boolean().optional().catch(undefined),
})

const imageInputSchema = z.object({ path: z.string().optional() })

export async function loadSessionTranscript(ctx: SurfaceContext, args: SessionTranscriptLoadArgs): Promise<SessionTranscriptLoadResult> {
  const requestStartedAt = performance.now()
  const detail = { sessionId: args.sessionId, olderPage: !!args.before }
  const api = ctx.apiForSession(args.ctx.session.sessionId)
  const loaded = await (args.history ?? (args.turnLimit
    ? sessionHistoryReader.consumeOrLoad(api, undefined, {
        sessionId: args.sessionId, projectPath: args.loadPath, provider: args.provider,
        turnLimit: args.turnLimit, before: args.before, deferArtifactHtml: true, replyLayout: true,
      })
    : api.loadSession(args.sessionId, args.loadPath, args.ctx, args.provider, undefined,
        { deferToolInputs: true })))
  measureOpenStep('historyWait', requestStartedAt, detail)
  const dependenciesStartedAt = performance.now()
  const history = (Array.isArray(loaded) ? loaded : loaded.messages).concat(args.pendingMessages ?? [])
  const dependencies = readTranscriptDependencies(ctx, history, args.serverId ?? serverConnections.serverIdForApi(api))
  const [, bodies] = await Promise.all([
    dependencies.automations.then(() => measureOpenStep('automationHydration', dependenciesStartedAt, detail)),
    dependencies.artifactFileBodies.then((read) => {
      measureOpenStep('artifactHydration', dependenciesStartedAt, detail)
      return read
    }),
  ])
  return materializeSessionTranscript(ctx, args, loaded, bodies)
}

export function readTranscriptDependencies(
  ctx: Pick<SurfaceContext, 'automationsStore' | 'worksStore'>,
  history: WireSessionLoadMessage[],
  sessionServerId: string,
) {
  const namesAutomation = history.some((message) => message.role === 'tool' && isAutomationSaveTool(message.toolName, message.toolInput))
  return {
    automations: namesAutomation && !ctx.automationsStore.hasLoadedHost(sessionServerId)
      ? ctx.automationsStore.loadAll(sessionServerId)
      : Promise.resolve(),
    artifactFileBodies: loadArtifactFileBodies(worksArtifactHtmlSources(ctx.worksStore), history, sessionServerId),
  }
}

export function activityMessage(activity: Activity, id: string, timestamp: number): Message {
  if (activity.kind === 'browser_captured') return { id, role: 'assistant', content: '', timestamp, activity, browserSnapshot: activity.snapshot }
  if (activity.kind === 'browser_recorded') return { id, role: 'assistant', content: '', timestamp, activity, browserRecording: activity.recording }
  return { id, role: 'system', content: '', timestamp, activity }
}

export function materializeSessionTranscript(
  ctx: SurfaceContext,
  args: SessionTranscriptLoadArgs,
  loaded: SessionHistoryPage | WireSessionLoadMessage[],
  artifactFileBodies?: ReadonlyMap<string, string>,
): SessionTranscriptLoadResult {
  const materializeStartedAt = performance.now()
  const serverId = args.serverId ?? serverConnections.serverIdForApi(ctx.apiForSession(args.ctx.session.sessionId))
  const pageMessages = Array.isArray(loaded) ? loaded : loaded.messages
  const history = args.pendingMessages?.length ? pageMessages.concat(args.pendingMessages) : pageMessages
  const before = Array.isArray(loaded) ? undefined : loaded.before
  const truncated = before !== undefined && before !== null
  if (args.shouldApply && !args.shouldApply()) {
    return { messages: [], planIds: [], progress: null, truncated: false }
  }

  const projectPath = encodePathAsFolder(args.displayCwd)
  const planIds: string[] = []
  const messages: Message[] = []
  const claimedWorks = new Set<string>()
  const claimedAutomations = new Set<string>()
  const toolById = new Map<string, Message>()
  const pendingMessages: WireSessionLoadMessage[] = []
  const agentConversations = new TranscriptAgentConversations(messages)

  const loadedHistory = history
  const resultsByToolId = new Map<string, WireSessionLoadMessage>()
  for (const message of history) {
    if (message.role === 'tool_result' && message.toolResultForId) {
      resultsByToolId.set(message.toolResultForId, message)
    }
  }
  let thinkingRunStartedAt: number | null = null
  const reader = ctx.presence?.currentUserId(serverId) ?? null
  for (const m of loadedHistory) {
    if (m.activity) {
      if (m.activity.kind === 'worktree_offer_decided') foldWorktreeOfferDecision(messages, m.activity)
      else if (showsActivity(m.activity, reader)) {
        messages.push(activityMessage(m.activity, m.messageId ?? `activity:${m.activity.id}`, m.timestamp))
      }
      continue
    }
    if (m.compaction) {
      if (!m.parentToolUseId) {
        messages.push({ id: m.messageId ?? nextMsgId(), role: 'system', content: '', timestamp: m.timestamp, compaction: m.compaction })
      }
      continue
    }
    if (m.role === 'reasoning') {
      if (thinkingRunStartedAt === null && !m.parentToolUseId) thinkingRunStartedAt = m.timestamp ?? null
      const thought = m.content.trim()
      if (!thought) continue
      const row: Message = { id: m.messageId ?? nextMsgId(), role: 'system', content: '', timestamp: m.timestamp ?? Date.now(), thoughts: [thought] }
      if (!m.parentToolUseId) messages.push(row)
      else {
        const parent = toolById.get(m.parentToolUseId)
        if (parent) (parent.subMessages ??= []).push(row)
        else if (before !== undefined) pendingMessages.push(m)
      }
      continue
    }
    if (m.role === 'tool_result') {
      const target = m.toolResultForId ? toolById.get(m.toolResultForId) : undefined
      if (target) {
        target.questionResult = m.questionResult
        if (m.secretOutcomes) target.secretOutcomes = m.secretOutcomes
        target.report = m.report
        target.errorHead = m.errorHead
        target.contentBytes = m.contentBytes
        if (m.toolImages) target.toolImages = m.toolImages
        if (m.toolAudio) target.toolAudio = m.toolAudio
        if (m.toolLeftOut) target.toolLeftOut = m.toolLeftOut
        target.toolStatus = m.status === 'error' ? 'error' : 'completed'
        if (m.timestamp) target.toolCompletedAt = m.timestamp
      } else if (before !== undefined && m.toolResultForId) {
        pendingMessages.push(m)
      }
      continue
    }

    const thinkingRunEndedAt = thinkingRunStartedAt
    thinkingRunStartedAt = null

    if (m.parentToolUseId) {
      const parent = toolById.get(m.parentToolUseId)
      if (parent) {
        if (!parent.subMessages) parent.subMessages = []
        if (m.role === 'tool' && m.toolName) {
          const child = {
            id: nextMsgId(),
            role: 'tool' as const,
            content: m.content,
            toolName: m.toolName,
            toolId: m.toolId,
            questionAnswer: m.questionAnswer,
            questionResult: m.questionResult,
            toolInput: m.toolInput,
            toolStatus: m.status === 'error' || m.toolStatus === 'error' ? 'error' as const : 'completed' as const,
            report: m.report,
            errorHead: m.errorHead,
            contentBytes: m.contentBytes,
            toolImages: m.toolImages,
            toolAudio: m.toolAudio,
            toolLeftOut: m.toolLeftOut,
            timestamp: m.timestamp ?? Date.now(),
          }
          parent.subMessages.push(child)
          if (m.toolId) toolById.set(m.toolId, child)
        } else if (m.role === 'assistant' && m.content) {
          parent.subMessages.push({
            id: nextMsgId(),
            role: 'assistant' as const,
            content: m.content,
            timestamp: m.timestamp ?? Date.now(),
          })
        }
        continue
      }
      if (before !== undefined) {
        pendingMessages.push(m)
        continue
      }
    }

    const msgTimestamp = m.timestamp ?? Date.now()
    const msg: any = {
      id: m.messageId ?? nextMsgId(),
      sourceSessionId: m.sourceSessionId,
      role: m.role,
      content: m.content,
      toolName: m.toolName,
      toolId: m.toolId,
      questionAnswer: m.questionAnswer,
      questionResult: m.questionResult,
      secretOutcomes: m.secretOutcomes,
      toolInput: m.toolInput,
      historyToolInput: m.toolInputKey ? {
        serverId, sessionId: args.sessionId, projectPath: args.loadPath,
        provider: args.provider, key: m.toolInputKey, summary: m.toolInput,
      } : undefined,
      toolStatus: m.toolStatus ?? (m.toolName ? 'completed' : undefined),
      planToolUseId: m.planToolUseId,
      timestamp: msgTimestamp,
    }
    if (m.role === 'user') {
      const attached = splitSentAttachments(stripSessionReferenceContext(m.content), serverId)
      msg.content = attached.text
      if (attached.attachments.length) {
        msg.attachments = attached.attachments
      }
    }
    if (m.role === 'user' && m.sender) msg.sender = m.sender
    if (m.role === 'user' && m.author) msg.author = m.author
    if (m.role === 'user' && m.suggestedBy) msg.suggestedBy = m.suggestedBy
    if (m.role === 'assistant' && m.replyHtmlLayout) msg.replyHtmlLayout = m.replyHtmlLayout
    if (m.role === 'user' && m.imageAttachmentRefs?.length) {
      msg.attachments = [...(msg.attachments ?? []), ...(imageRefAttachments(m.imageAttachmentRefs) ?? [])]
    }
    if (m.role === 'user' && m.imageAttachments?.length) {
      msg.attachments = [...(msg.attachments ?? []), ...m.imageAttachments.map((image) => ({
        name: '',
        dataUrl: image.dataUrl,
        mimeType: image.mimeType,
        type: 'image' as const,
      }))]
    }
    if (thinkingRunEndedAt !== null && m.role === 'tool') {
      const ms = msgTimestamp - thinkingRunEndedAt
      if (ms > 0) msg.thinkingMs = ms
    }
    if (m.role === 'tool' && m.toolId) toolById.set(m.toolId, msg)
    if (m.role === 'tool' && m.report) msg.report = m.report
    if (m.role === 'tool') {
      msg.errorHead = m.errorHead
      msg.contentBytes = m.contentBytes
      if (m.toolImages) msg.toolImages = m.toolImages
      if (m.toolAudio) msg.toolAudio = m.toolAudio
      if (m.toolLeftOut) msg.toolLeftOut = m.toolLeftOut
    }

    if (m.role === 'tool' && m.isSubagent) {
      msg.subMessages = []
      msg.subagentType = m.subagentType
    } else if (m.role === 'tool' && m.toolName === 'mcp__solus__codex_subagent') {
      msg.subMessages = []
      msg.subagentType = 'codex'
    } else if (m.role === 'tool' && m.toolName?.slice(m.toolName.lastIndexOf('.') + 1) === 'claude_subagent') {
      msg.subMessages = []
      msg.subagentType = 'claude'
      msg.report = m.report
    } else if (m.role === 'tool' && (m.toolName === 'Task' || m.toolName === 'Agent')) {
      msg.subMessages = []
      msg.subagentType = 'claude'
    }

    if (m.role === 'plan' && m.planContent) {
      const toolUseId = m.planToolUseId || uuid()
      msg.planToolUseId = toolUseId
      msg.planId = ctx.planStore.upsertFromHistory({
        serverId,
        sessionId: args.ctx.session.sessionId,
        planToolUseId: toolUseId,
        projectPath,
        cwd: args.displayCwd,
        content: m.planContent,
        filePath: m.planFilePath,
        timestamp: m.timestamp ?? Date.now(),
      })
      planIds.push(msg.planId)
    } else if (m.role === 'tool' && isCreateWorkTool(m.toolName)) {
      messages.push(msg)
      let title = 'Untitled'
      let docType: 'doc' | 'slides' = 'doc'
      try {
        const input = createWorkInputSchema.parse(JSON.parse(m.toolInput || '{}'))
        if (input.title) title = input.title
        if (input.doc_type) docType = input.doc_type
      } catch {}
      const workId = resolveCreatedWork(ctx, title, args.ctx.session.sessionId, claimedWorks)
      messages.push({
        id: nextMsgId(),
        role: 'assistant' as const,
        content: '',
        workRef: { workId, title, workType: docType, contentVersion: 1 },
        timestamp: m.timestamp ?? Date.now(),
      })
      continue
    } else if (m.role === 'tool' && isAutomationSaveTool(m.toolName, m.toolInput)) {
      messages.push(msg)
      let input = automationInputSchema.parse({})
      try {
        input = automationInputSchema.parse(JSON.parse(m.toolInput || '{}'))
      } catch {}
      const automationRef = resolveSavedAutomation(ctx, input, claimedAutomations)
      if (automationRef) {
        messages.push({
          id: nextMsgId(),
          role: 'assistant' as const,
          content: '',
          automationRef,
          timestamp: m.timestamp ?? Date.now(),
        })
      }
      continue
    } else if (m.role === 'tool' && m.toolName?.endsWith('update_work')) {
      messages.push(msg)
      const result = resultsByToolId.get(m.toolId ?? '') ?? m
      const revision = workUpdateFromHistory(m, result, (workId) => ctx.worksStore.get(workId), artifactFileBodies?.get(m.toolId ?? ''))
      if (revision) messages.push(revision)
      continue
    } else if (m.role === 'tool' && isArtifactRenderTool(m.toolName)) {
      messages.push(msg)
      const result = resultsByToolId.get(m.toolId ?? '') ?? m
      if (result.status === 'error' || m.toolStatus === 'error' || m.toolStatus === 'running') continue
      try {
        const input = artifactInputSchema.parse(JSON.parse(m.toolInput || '{}'))
        if (input.preview) continue
        const kind = input.kind === 'image' ? 'image' : 'html'
        const html = input.html_path ? artifactFileBodies?.get(m.toolId ?? '') : input.html
        if (kind === 'html' && input.html_path && html === undefined) continue
        const historyHtml = kind === 'html' && html === undefined && !input.html_path && m.toolInputKey && result.artifactWorkRef?.contentVersion
          ? { serverId, sessionId: args.sessionId, projectPath: args.loadPath, provider: args.provider, key: m.toolInputKey }
          : undefined
        let path = input.path
        if (path && !isAbsoluteHostPath(path)) path = joinHostPath(args.displayCwd, path)
        let workRef: Message['workRef']
        if (kind === 'html' && (html || historyHtml)) {
          const ref = result.artifactWorkRef
          if (ref) workRef = { workId: ref.workId, title: ref.title, workType: 'artifact', contentVersion: ref.contentVersion }
        }
        messages.push({
          id: nextMsgId(),
          role: 'assistant' as const,
          content: '',
          artifact: historyHtml ? { kind, path, historyHtml, toolId: m.toolId } : { kind, html, path, toolId: m.toolId },
          workRef,
          timestamp: m.timestamp ?? Date.now(),
        })
      } catch {}
      continue
    } else if (m.role === 'tool' && isAgentConversationTool(m.toolName)) {
      messages.push(msg)
      const waited = agentConversations.applyToolRow(
        m.toolName ?? '',
        m.toolInput,
        m.agentConversationResults ?? (m.toolId ? resultsByToolId.get(m.toolId)?.agentConversationResults : undefined) ?? [],
        m.timestamp ?? Date.now(),
      )
      if (waited) messages.push(waited)
      continue
    } else if (m.role === 'user') {
      const relay = agentConversations.applyUserRow(m.content || '', msgTimestamp)
      if (relay) { messages.push(relay); continue }
      if (!isAgentNotice(m.content || '')) agentConversations.closeTurn()
    } else if (m.role === 'tool' && isCodexImageGenerationTool(m.toolName)) {
      try {
        const input = imageInputSchema.parse(JSON.parse(m.toolInput || '{}'))
        let path = input.path
        if (path && !isAbsoluteHostPath(path)) path = joinHostPath(args.displayCwd, path)
        if (path) {
          messages.push({
            id: nextMsgId(),
            role: 'assistant' as const,
            content: '',
            artifact: { kind: 'image', path },
            timestamp: m.timestamp ?? Date.now(),
          })
          continue
        }
      } catch {}
    }

    messages.push(msg)
  }

  agentConversations.finish()
  const progress = progressFromMessages(messages)
  measureOpenStep('materializeTranscript', materializeStartedAt, {
    sessionId: args.sessionId, olderPage: !!args.before, messageCount: messages.length,
  })
  return {
    messages,
    planIds,
    progress,
    truncated,
    before,
    pendingMessages,
    endsInRefusedLogin: !args.before && history.at(-1)?.loginRefused === true,
  }
}

export function loadRestoredSessionTranscript(
  ctx: WorkspaceContext,
  args: Omit<SessionTranscriptLoadArgs, 'turnLimit'>,
): ReturnType<typeof loadSessionTranscript> {
  return loadSessionTranscript(ctx, { ...args, turnLimit: INITIAL_HISTORY_TURNS })
}


export function syncPendingInputFromEvent(ctx: WorkspaceContext, session: Session, events: NormalizedEvent[]): void {
  const newPermissions: PermissionRequest[] = []
  const newQuestions: QuestionRequest[] = []
  const hasPlanEvent = events.some((e) => e.type === 'plan')
  for (const event of events) {
    if (event.type === 'permission_request') newPermissions.push(toPermissionRequest(event))
    else if (event.type === 'question_request') newQuestions.push(toQuestionRequest(event))
  }
  session.permissionQueue.splice(0, session.permissionQueue.length, ...newPermissions)
  for (const question of session.questionQueue) {
    if (question.responseMode === 'message' || !question.remarks) continue
    const kept = newQuestions.find((next) => next.questionId === question.questionId)
    if (kept) kept.remarks = question.remarks
    else recoverQuestionRemarks(session, question)
  }
  const asyncQuestions = session.questionQueue.filter((question) => question.responseMode === 'message')
  session.questionQueue.splice(0, session.questionQueue.length, ...newQuestions, ...asyncQuestions)

  if (!hasPlanEvent && session.agentSessionId) {
    ctx.clearPlanWaiting(session.agentSessionId)
  }
}

export function reconcileQueuedPromptsForSession(session: Session, queuedPrompts: QueuedPromptSnapshot[]): void {
  const serverClientPromptIds = new Set(
    queuedPrompts.flatMap((prompt) => prompt.clientPromptId ? [prompt.clientPromptId] : []),
  )
  const localPrompts = session.outboundPrompts.filter(
    (prompt) => prompt.state !== 'queued' && !serverClientPromptIds.has(prompt.clientPromptId),
  )
  const serverPrompts = queuedPrompts.map((prompt) => {
    const existing = prompt.clientPromptId
      ? session.outboundPrompts.find((outbound) => outbound.clientPromptId === prompt.clientPromptId)
      : undefined
    return {
      ...existing,
      ...prompt,
      queueAttachments: prompt.attachments,
      clientPromptId: prompt.clientPromptId ?? `queued:${prompt.queueId}`,
      state: 'queued' as const,
      attachments: prompt.attachments
        ? prompt.attachments.map((attachment) => ({ ...existing?.attachments?.find((item) => item.id === attachment.id), ...attachment, path: attachment.hostPath ?? '',
          dataUrl: attachment.dataUrl ?? existing?.attachments?.find((item) => item.path === attachment.hostPath)?.dataUrl }))
        : existing?.attachments ?? imageRefAttachments(prompt.imageRefs),
    }
  })
  session.outboundPrompts.splice(
    0,
    session.outboundPrompts.length,
    ...localPrompts,
    ...serverPrompts,
  )
}
