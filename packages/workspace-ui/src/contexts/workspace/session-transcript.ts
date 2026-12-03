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

// ─── Transcript loader ───


/** Matches both Claude (`mcp__solus__create_work`) and Codex (`create_work`). */
function isCreateWorkTool(name: string | undefined): boolean {
  return !!name && name.endsWith('create_work')
}


function isCodexImageGenerationTool(name: string | undefined): boolean {
  return name === 'ImageGeneration'
}

const automationActionSchema = z.object({ action: z.string().optional() })

/** Matches a call that saved an automation, for both Claude (mcp__solus__*) and
 *  Codex (bare name): manage_automations create or update, or the create_automation
 *  and update_automation tools of an older transcript. */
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

/**
 * Resolve the automation a historical create/update call targeted so its card
 * can re-render. update carries the exact `automation_id`; create only has the
 * name, so we match by name (skipping ids already claimed this pass). Returns
 * undefined if nothing matches (the automation was since deleted) — the card is
 * then skipped, leaving just the tool row.
 */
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

/**
 * Resolve the persisted work for a historical create_work call. The tool result
 * carrying the real id is dropped during history parsing, so we correlate by
 * title among works this session collaborated on, skipping ids already claimed
 * earlier in the same transcript pass. Returns '' if nothing matches (the card
 * still renders its title, just without a load target).
 */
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
  /** Read only the newest `turnLimit` user turns, as one page with a cursor
   *  to older ones. Without it the whole transcript is read. */
  turnLimit?: number
  /** A restore can start this read while resolving the session's identity. */
  history?: Promise<WireSessionLoadMessage[] | SessionHistoryPage>
  before?: string
  pendingMessages?: WireSessionLoadMessage[]
  shouldApply?: () => boolean
  /** The host the page was read from, when no tab's run names it (a cloud record). */
  serverId?: string
}

interface SessionTranscriptLoadResult {
  messages: Message[]
  planIds: string[]
  progress: SessionProgress | null
  truncated: boolean
  before?: string | null
  pendingMessages?: WireSessionLoadMessage[]
  /** The newest page ends with a turn whose login the provider refused. */
  endsInRefusedLogin?: boolean
}

// Enum fields degrade alone: an unknown value from a newer host drops that
// field, not the whole tool-input record (the card would lose its title).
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

/**
 * The reads a page's rows wait for: the automations its saves name, and the
 * HTML its `html_path` artifact calls wrote. Both decide which cards the rows
 * hold. They do not wait for each other. An automation and an artifact are
 * saved on the host the session ran on, so the rows wait for that host only.
 * Both stores keep what they read and share a read in flight, so a read
 * started before the click (a rest on the row) serves the open.
 */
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

/**
 * The message that an activity row becomes, live and from history. A browser
 * capture is drawn as its card, so it is an assistant row with the reference;
 * each other activity is a system row.
 */
export function activityMessage(activity: Activity, id: string, timestamp: number): Message {
  if (activity.kind === 'browser_captured') return { id, role: 'assistant', content: '', timestamp, activity, browserSnapshot: activity.snapshot }
  if (activity.kind === 'browser_recorded') return { id, role: 'assistant', content: '', timestamp, activity, browserRecording: activity.recording }
  return { id, role: 'system', content: '', timestamp, activity }
}

/** Purely synchronous conversion of an already-read page. The first mounted
 * conversation uses it before secondary stores have loaded. Their cards are
 * reconciled by the normal asynchronous hydration path. */
export function materializeSessionTranscript(
  ctx: SurfaceContext,
  args: SessionTranscriptLoadArgs,
  loaded: SessionHistoryPage | WireSessionLoadMessage[],
  /** The HTML of each `html_path` artifact call, by tool id. Without it those cards wait for the asynchronous load. */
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
  // Work ids already mapped to a card this pass, so repeated titles across
  // multiple create_work calls don't all resolve to the same work.
  const claimedWorks = new Set<string>()
  const claimedAutomations = new Set<string>()
  // Tool messages by tool_use id (main thread + nested) so sub-agent children
  // and the Agent tool's own result can be reattached to their tool message.
  const toolById = new Map<string, Message>()
  const pendingMessages: WireSessionLoadMessage[] = []
  // Agent-conversation cards rebuild from session-tool rows + [session report] user turns,
  // mirroring the live AgentConversationTracker's one-card-per-agent-per-turn keying.
  const agentConversations = new TranscriptAgentConversations(messages)

  const loadedHistory = history
  const resultsByToolId = new Map<string, WireSessionLoadMessage>()
  for (const message of history) {
    if (message.role === 'tool_result' && message.toolResultForId) {
      resultsByToolId.set(message.toolResultForId, message)
    }
  }
  // History has no span boundaries. Keep the first timestamp for the next tool duration.
  let thinkingRunStartedAt: number | null = null
  const reader = ctx.presence?.currentUserId(serverId) ?? null
  for (const m of loadedHistory) {
    // Activity the host merged in by its time (plans/012 §5): a row of its own,
    // outside the thinking run, and only where the reader is meant to see it.
    if (m.activity) {
      if (m.activity.kind === 'worktree_offer_decided') foldWorktreeOfferDecision(messages, m.activity)
      else if (showsActivity(m.activity, reader)) {
        messages.push(activityMessage(m.activity, m.messageId ?? `activity:${m.activity.id}`, m.timestamp))
      }
      continue
    }
    // A context compaction the provider recorded: the same divider the live
    // `context_compaction` stop draws, outside the thinking run.
    if (m.compaction) {
      if (!m.parentToolUseId) {
        messages.push({ id: m.messageId ?? nextMsgId(), role: 'system', content: '', timestamp: m.timestamp, compaction: m.compaction })
      }
      continue
    }
    if (m.role === 'reasoning') {
      if (thinkingRunStartedAt === null) thinkingRunStartedAt = m.timestamp ?? null
      const thought = m.content.trim()
      if (!m.parentToolUseId && thought) messages.push({ id: m.messageId ?? nextMsgId(), role: 'system', content: '', timestamp: m.timestamp ?? Date.now(), thoughts: [thought] })
      continue
    }
    if (m.role === 'tool_result') {
      // Land the result on its tool message — the Agent tool's own result flips
      // its card to done; an inner tool's result lands in subMessages. Never a
      // flat user/system bubble, so reloads don't re-leak sub-agent output.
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

    // Whatever message follows the run of reasoning turns ends it, whether or not
    // it has anywhere to print the figure.
    const thinkingRunEndedAt = thinkingRunStartedAt
    thinkingRunStartedAt = null

    // Sub-agent activity reconstructs into the spawning tool's nested transcript,
    // mirroring the live reducer — never the flat thread.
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
        // An asynchronous child's activity may follow a later user turn. Keep
        // it until its owning call arrives, rather than leaking it inline.
        pendingMessages.push(m)
        continue
      }
      // Legacy window: no replay cursor is available.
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
    // The reply's content is kept as read, so the frame offsets stay valid.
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
    // Only a tool call keeps the figure — the activity block is the one place
    // with somewhere to print it. A prose block keeps the thoughts before it.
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

    // A subagent tool call (Task/Agent, codex_subagent, or claude_subagent) renders as a
    // SubagentGroup row, not a plain tool row. The live reducer sets subMessages via isSubagent; reload
    // has no such flag, so re-seed it here. The tool_result pass above reattaches the answer.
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
        // A plan is named by its session, not by the thread the transcript was read from.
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
      // A create_work call replays as a tool row (debug visibility) followed by its
      // work card. The real id lived in the dropped tool result, so resolve by title.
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
      // An automation create or update call replays as a tool row (debug visibility)
      // followed by its automation card. The id lived in the dropped tool result,
      // so resolve against the store by id (update) or name (create).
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
      // A render_artifact call replays as a tool row (debug visibility) followed by
      // its rendered artifact. The tool input carries everything to re-render.
      // Receipt metadata keeps the saved identity even after a rename.
      messages.push(msg)
      const result = resultsByToolId.get(m.toolId ?? '') ?? m
      if (result.status === 'error' || m.toolStatus === 'error' || m.toolStatus === 'running') continue
      try {
        const input = artifactInputSchema.parse(JSON.parse(m.toolInput || '{}'))
        // A preview is the agent's own check: it showed nothing live, so it replays as no card.
        if (input.preview) continue
        const kind = input.kind === 'image' ? 'image' : 'html'
        // A call that named an html_path holds no HTML: it shows the revision it wrote, or no card.
        const html = input.html_path ? artifactFileBodies?.get(m.toolId ?? '') : input.html
        if (kind === 'html' && input.html_path && html === undefined) continue
        // The host left a saved render's HTML out of the page; the frame reads it when it mounts.
        const historyHtml = kind === 'html' && html === undefined && !input.html_path && m.toolInputKey && result.artifactWorkRef?.contentVersion
          ? { serverId, sessionId: args.sessionId, projectPath: args.loadPath, provider: args.provider, key: m.toolInputKey }
          : undefined
        let path = input.path
        // The stored path may be relative to the working directory; resolve it so
        // the host can sign a URL for the file on reload.
        if (path && !isAbsoluteHostPath(path)) path = joinHostPath(args.displayCwd, path)
        let workRef: Message['workRef']
        if (kind === 'html' && (html || historyHtml)) {
          // Never infer artifact identity from a title: two artifacts can share
          // a title, and a later rename must not break the revision chain.
          const ref = result.artifactWorkRef
          if (ref) workRef = { workId: ref.workId, title: ref.title, workType: 'artifact', contentVersion: ref.contentVersion }
        }
        messages.push({
          id: nextMsgId(),
          role: 'assistant' as const,
          content: '',
          // The call's id lets a replayed render find this card instead of adding one.
          artifact: historyHtml ? { kind, path, historyHtml, toolId: m.toolId } : { kind, html, path, toolId: m.toolId },
          workRef,
          timestamp: m.timestamp ?? Date.now(),
        })
      } catch {}
      continue
    } else if (m.role === 'tool' && isAgentConversationTool(m.toolName)) {
      // A session-orchestration call replays as a tool row (debug visibility)
      // followed by its agent-conversation card; report user turns below fill replies in.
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
      // A [session report] turn is model context, never a bubble. Its payload
      // lands in the agent-conversation card it settles, and a row names its
      // sessions at the top of the parent's reply. A genuine user turn cuts
      // the one-card-per-agent-per-turn boundary.
      const relay = agentConversations.applyUserRow(m.content || '', msgTimestamp)
      if (relay) { messages.push(relay); continue }
      if (!isAgentNotice(m.content || '')) agentConversations.closeTurn()
    } else if (m.role === 'tool' && isCodexImageGenerationTool(m.toolName)) {
      // The image path was already resolved in the main process (codexItemToMessage).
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

/** Initial hydration always leaves older messages on the host, including both
 * sides of a provider handoff. Full history expansion uses loadSessionTranscript
 * directly after the user asks for it. */
export function loadRestoredSessionTranscript(
  ctx: WorkspaceContext,
  args: Omit<SessionTranscriptLoadArgs, 'turnLimit'>,
): ReturnType<typeof loadSessionTranscript> {
  return loadSessionTranscript(ctx, { ...args, turnLimit: INITIAL_HISTORY_TURNS })
}

// ─── Pending input sync ───

export function syncPendingInputFromEvent(ctx: WorkspaceContext, session: Session, events: NormalizedEvent[]): void {
  const newPermissions: PermissionRequest[] = []
  const newQuestions: QuestionRequest[] = []
  const hasPlanEvent = events.some((e) => e.type === 'plan')
  for (const event of events) {
    if (event.type === 'permission_request') newPermissions.push(toPermissionRequest(event))
    else if (event.type === 'question_request') newQuestions.push(toQuestionRequest(event))
  }
  session.permissionQueue.splice(0, session.permissionQueue.length, ...newPermissions)
  // The host's list replaces each blocking question. One it still holds keeps
  // what the user typed in its card; one it no longer holds gives that text
  // back to the composer.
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
      // The sender keeps its own local previews; every other client renders the
      // snapshot's host refs, which is all a reconnect carries.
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
