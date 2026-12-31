import { resolve } from 'node:path'
import { resolveHomePath } from '../../platform/paths'
import { loadHistoryPage, readProviderHistoryCursor, type HistorySegment } from './history-page'
import { lineageSwitchDivider } from './thread-activity'
import { selectSubagentHistory } from './subagent-history'
import { createLogger } from '../../logger'
import { isRawReviewSkill } from '../agents/review-command'
import { getIndexedSession } from '../../db/session-indexer'
import { workspaceThreadWasMoved, resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { copyCachedRowsDigest } from '../../data/sessions/history-blocks'
import { withPromptSenders } from '../../data/activity/prompt-senders'
import type { Actor } from '../../admission/actor'
import { ANY_ORGANIZATION, isAnyOrganization, recordScopeOf } from '../../admission/principal'
import { isPlanIndexComplete, listIndexedPlans } from '../../plans/plan-index'
import { getSessionRecord, organizationOfSession } from '../../data/sessions/session-records'
import { readSessionExecution } from '../../data/sessions/session-executions'
import { sessionMetaFromRecord } from '@solus/contracts/session-record-meta'
import type { AgentId, AgentUsageLimits, IpcContext, PermissionMode, PlanDescriptor, PluginCommandsResult, SessionLineageResolution, SessionMeta, SessionDescription, ThreadGoal, ThreadGoalSetRequest } from '@solus/contracts/types'
import { startsHistoryTurn, type HistoryFindRequest, type SessionHistoryPageRequest, type SessionSubagentRequest, type ProviderHistoryPage, type SessionLoadMessage, type SessionPreviewResult } from '@solus/contracts/session-history'
import { type TurnSeat } from '../seats/seat-manager'
import type { ProviderRuntime } from '../seats/provider-runtime'
import type { SessionRuntime } from '../session-runtime'
import type { TranscriptMark } from '../agents/agent-backend'
import { ANTIGRAVITY_GOAL_CHANGE } from './antigravity-goals'

const log = createLogger('SessionRuntime', 'session-history.ts')

const SUBAGENT_PAGE_TURNS = 20

function historySegments(lineage: SessionLineageResolution | null, provider: AgentId, sessionId: string, projectPath: string | undefined): HistorySegment[] {
  if (!lineage) return [{ provider, sessionId, projectPath }]
  return lineage.members.map((member, index) => {
    const previous = lineage.members[index - 1]
    return {
      provider: member.provider,
      sessionId: member.providerSessionId,
      projectPath: member.cwd || projectPath,
      divider: previous && previous.provider !== member.provider ? lineageSwitchDivider(lineage.sessionId, previous, member) : undefined,
    }
  })
}

export function settledHistory(messages: SessionLoadMessage[], runningTurnStartedAt: number, readAt: number): SessionLoadMessage[] {
  const from = Math.floor(runningTurnStartedAt / 1000) * 1000
  let cut = messages.length
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!startsHistoryTurn(message)) continue
    if (message.timestamp < from || message.timestamp > readAt) break
    cut = index
  }
  return cut === messages.length ? messages : messages.slice(0, cut)
}

export interface HistoryReadProfile {
  lineageMs: number
  providerMs: number
  sendersMs: number
}

const AGENT_DISPLAY_NAMES = new Map<AgentId, string>([
  ['claude-code', 'Claude Code'],
  ['codex', 'Codex'],
  ['opencode', 'OpenCode'],
  ['replay', 'Replay (dev)'],
  ['antigravity', 'Google Antigravity'],
])

export interface SessionMark extends TranscriptMark {
  lineageToken: string | undefined
}

export interface SessionGrowth {
  messages: SessionLoadMessage[]
  mark: SessionMark | null
}

interface SettledPage {
  sessionId: string
  key: string
  turn: number
  lineageToken: string | undefined
  page: Promise<ProviderHistoryPage>
}

export class SessionHistory {
  private readonly settledPages = new Map<string, SettledPage>()

  constructor(private readonly rt: SessionRuntime) {}

  async listPlansForProviders(actor: Actor, agentIds: AgentId[], projectPath: string | undefined, allProjects: boolean): Promise<PlanDescriptor[]> {
    const settled = await Promise.allSettled(agentIds.map((agentId) => this.listPlans(actor, agentId, projectPath, allProjects)))
    const plans = settled.flatMap((result) => result.status === 'fulfilled' ? result.value : [])
    plans.sort((a, b) => b.timestamp - a.timestamp)
    return plans
  }

  invalidatePlanCaches(sessionId: string): void {
    for (const agentId of this.rt.getBackendIds()) {
      this.rt.backendFor(agentId).invalidatePlanCache?.(sessionId)
    }
  }

  async loadSessionSubagent(request: SessionSubagentRequest): Promise<ProviderHistoryPage> {
    const parent = await this.loadSession(request.provider, request.sessionId, request.projectPath)
    const selected = selectSubagentHistory(parent, request.toolId, request.provider)
    if (!selected.threadId) return { messages: selected.messages, before: null }
    return loadHistoryPage(
      JSON.stringify([request.sessionId, request.toolId, selected.threadId]),
      [{ provider: selected.provider, sessionId: selected.threadId, projectPath: request.projectPath }],
      SUBAGENT_PAGE_TURNS, request.before,
      (segment, turnLimit, before) => this.readProviderPage(segment, turnLimit, before),
    )
  }

  async loadSessionPage(
    request: SessionHistoryPageRequest,
    profile?: HistoryReadProfile,
    runningTurnStartedAt: number | null | Promise<number | null | undefined> | undefined = this.rt.runningTurnStartedAt(request.sessionId),
  ): Promise<ProviderHistoryPage> {
    const { provider, sessionId, projectPath } = request
    const readAt = Date.now()
    const startedAt = performance.now()
    const lineage = resolveSessionLineageById(sessionId)
    const segments = historySegments(lineage, provider, sessionId, projectPath)
    const lineageAt = performance.now()
    const scope = JSON.stringify(lineage ? [lineage.sessionId] : [provider, sessionId])
    const compact = !!request.compactTurns && !request.find && !request.throughEntryId
    const readHistory = (cachePage: boolean) => loadHistoryPage(
      scope, segments, request.turnLimit, request.before,
      async (segment, turnLimit, before) => {
        const page = await this.readProviderPage(segment, turnLimit, before, cachePage, compact)
        if (!lineage || !segment.sessionId || !page.messages.some((message) => message.forkPointId)) return page
        const messages = page.messages.map((message) => message.forkPointId
          ? { ...message, sourceSessionId: segment.sessionId ?? undefined }
          : message)
        copyCachedRowsDigest(page.messages, messages, JSON.stringify(['lineage-fork-source', segment.sessionId]))
        return { ...page, messages }
      },
    )
    const turnAtRead = request.before === undefined ? this.rt.runningTurnStartedAt(sessionId) : undefined
    let page: ProviderHistoryPage
    if (turnAtRead === undefined) {
      if (request.before === undefined) this.forgetSettledPages(sessionId)
      page = await readHistory(true)
      const leftOutTurn = await runningTurnStartedAt
      if (!request.before && leftOutTurn != null) {
        page.messages = settledHistory(page.messages, leftOutTurn, readAt)
        page.runningTurnStartedAt = leftOutTurn
      }
    } else {
      const settled = this.settledPage(
        { sessionId, key: JSON.stringify([scope, request.turnLimit, compact]), turn: turnAtRead, lineageToken: lineage?.lineageToken },
        async () => {
          const read = await readHistory(false)
          return { messages: settledHistory(read.messages, turnAtRead, readAt), before: read.before }
        },
      )
      const [leftOutTurn, kept] = await Promise.all([runningTurnStartedAt, settled])
      if (leftOutTurn === turnAtRead) {
        page = { messages: kept.messages.map((row) => ({ ...row })), before: kept.before, runningTurnStartedAt: turnAtRead }
      } else {
        page = await readHistory(leftOutTurn == null)
        if (leftOutTurn != null) {
          page.messages = settledHistory(page.messages, leftOutTurn, readAt)
          page.runningTurnStartedAt = leftOutTurn
        }
      }
    }
    const providerAt = performance.now()
    await withPromptSenders(ANY_ORGANIZATION, lineage?.sessionId ?? sessionId, page.messages)
    if (profile) {
      profile.lineageMs += lineageAt - startedAt
      profile.providerMs += providerAt - lineageAt
      profile.sendersMs += performance.now() - providerAt
    }
    return page
  }

  private settledPage(turn: Omit<SettledPage, 'page'>, read: () => Promise<ProviderHistoryPage>): Promise<ProviderHistoryPage> {
    const kept = this.settledPages.get(turn.key)
    if (kept && kept.turn === turn.turn && kept.lineageToken === turn.lineageToken) return kept.page
    for (const [key, other] of this.settledPages) {
      if (this.rt.runningTurnStartedAt(other.sessionId) !== other.turn) this.settledPages.delete(key)
    }
    const entry: SettledPage = { ...turn, page: read() }
    this.settledPages.set(turn.key, entry)
    entry.page.catch(() => {
      if (this.settledPages.get(turn.key) === entry) this.settledPages.delete(turn.key)
    })
    return entry.page
  }

  private forgetSettledPages(sessionId: string): void {
    for (const [key, kept] of this.settledPages) {
      if (kept.sessionId === sessionId) this.settledPages.delete(key)
    }
  }

  async findSessionHistory(request: SessionHistoryPageRequest, find: HistoryFindRequest, before: string | undefined) {
    if (before === undefined) return undefined
    const { provider, sessionId, projectPath } = request
    const lineage = resolveSessionLineageById(sessionId)
    const segments = historySegments(lineage, provider, sessionId, projectPath)
    const segment = segments.length === 1 ? segments[0] : undefined
    if (!segment?.sessionId) return undefined
    const backend = this.rt.backendFor(segment.provider)
    if (!backend.findSessionHistory) return undefined
    const scope = JSON.stringify(lineage ? [lineage.sessionId] : [provider, sessionId])
    const cursor = readProviderHistoryCursor(scope, segments, before)
    if (!cursor.before) return undefined
    const result = await backend.findSessionHistory(segment.sessionId, find, cursor.before)
    if (result?.kind === 'window') {
      if (lineage) for (const row of result.page.messages) {
        if (row.forkPointId) row.sourceSessionId = segment.sessionId
      }
      await withPromptSenders(ANY_ORGANIZATION, lineage?.sessionId ?? sessionId, result.page.messages)
    }
    return result
  }

  async loadHandoffPage(provider: AgentId, threadId: string, projectPath: string | undefined, turnLimit: number, before?: string, cachePage?: boolean): Promise<ProviderHistoryPage> {
    const lineage = resolveSessionLineageById(threadId)
    return loadHistoryPage(
      JSON.stringify(lineage ? [lineage.sessionId] : [provider, threadId]), historySegments(lineage, provider, threadId, projectPath),
      turnLimit, before,
      async (segment, segmentTurnLimit, segmentBefore) => {
        const memberThreadId = segment.sessionId!
        let page: ProviderHistoryPage
        try {
          page = await this.readProviderPage(segment, segmentTurnLimit, segmentBefore, cachePage)
        } catch (error) {
          if (!lineage) throw error
          log.warn('session_handoff_segment_load_failed', {
            sessionId: lineage.sessionId, provider: segment.provider, agentSessionId: memberThreadId,
            error: error instanceof Error ? error.message : String(error),
          })
          return { messages: [], before: null }
        }
        if (segmentBefore === undefined) page.messages = this.rt.handoffs.handoffCarry.merge(memberThreadId, page.messages)
        if (lineage) page.messages = page.messages.map((message) => ({ ...message, sourceProvider: segment.provider, sourceSessionId: memberThreadId }))
        return page
      },
    )
  }

  async loadHandoffFirstTurn(provider: AgentId, threadId: string, projectPath: string | undefined): Promise<SessionLoadMessage[]> {
    const lineage = resolveSessionLineageById(threadId)
    const segment = historySegments(lineage, provider, threadId, projectPath).find((candidate) => candidate.sessionId)
    const backend = segment && this.rt.backendFor(segment.provider)
    if (!segment || !backend?.loadSessionFirstTurn) return []
    const memberThreadId = segment.sessionId!
    try {
      const messages = await backend.loadSessionFirstTurn(memberThreadId, segment.projectPath)
      return lineage ? messages.map((message) => ({ ...message, sourceProvider: segment.provider, sourceSessionId: memberThreadId })) : messages
    } catch (error) {
      if (!lineage) throw error
      log.warn('session_handoff_segment_load_failed', {
        sessionId: lineage.sessionId, provider: segment.provider, agentSessionId: memberThreadId,
        error: error instanceof Error ? error.message : String(error),
      })
      return []
    }
  }

  private async readProviderPage(segment: HistorySegment, turnLimit: number, before?: string, cachePage?: boolean, compactTurns?: boolean): Promise<ProviderHistoryPage> {
    const backend = this.rt.backendFor(segment.provider)
    if (!backend.loadSessionPage) throw new Error('This provider does not support history pages.')
    return backend.loadSessionPage({ sessionId: segment.sessionId!, projectPath: segment.projectPath, turnLimit, before, cachePage, compactTurns })
  }

  async loadSession(agentId: AgentId, sessionId: string, projectPath?: string, limit?: number): Promise<SessionLoadMessage[]> {
    const messages = await this.loadProviderSession(agentId, sessionId, projectPath, limit)
    return withPromptSenders(ANY_ORGANIZATION, resolveSessionLineageById(sessionId)?.sessionId ?? sessionId, messages)
  }

  /** The rows added since `since`, or every row without it. Null when only `loadSession` gives a correct answer. */
  async loadSessionGrowth(agentId: AgentId, sessionId: string, projectPath: string | undefined, since: SessionMark | null): Promise<SessionGrowth | null> {
    const lineage = resolveSessionLineageById(sessionId)
    const lineageToken = lineage?.lineageToken
    if (lineage && lineage.members.length > 1 || since && since.lineageToken !== lineageToken) return null
    const { provider, providerSessionId: threadId, cwd } = lineage?.active ?? { provider: agentId, providerSessionId: sessionId, cwd: '' }
    if (!threadId || this.rt.handoffs.handoffCarry.get(threadId)) return null
    const growth = await this.rt.backendFor(provider).loadSessionGrowth?.(threadId, cwd || projectPath, since)
    if (!growth) return null
    const messages = lineage
      ? growth.messages.map((message) => ({ ...message, sourceProvider: provider, sourceSessionId: threadId }))
      : growth.messages
    if (!since) await withPromptSenders(ANY_ORGANIZATION, lineage?.sessionId ?? sessionId, messages)
    return { messages, mark: growth.mark && { ...growth.mark, lineageToken } }
  }

  private async loadProviderSession(agentId: AgentId, sessionId: string, projectPath?: string, limit?: number): Promise<SessionLoadMessage[]> {
    let handoff = resolveSessionLineageById(sessionId)
    if (!handoff) return this.rt.handoffs.handoffCarry.merge(sessionId, await this.rt.backendFor(agentId).loadSession(sessionId, projectPath, limit))

    for (let attempt = 0; attempt < 2; attempt++) {
      const loaded: SessionLoadMessage[][] = []
      for (const member of handoff.members) {
        if (!member.providerSessionId) {
          loaded.push([])
          continue
        }
        try {
          loaded.push(this.rt.handoffs.handoffCarry.merge(member.providerSessionId, await this.rt.backendFor(member.provider).loadSession(
            member.providerSessionId,
            member.cwd || projectPath,
            limit,
          )))
        } catch (error) {
          log.warn('session_handoff_segment_load_failed', {
            sessionId: handoff.sessionId,
            provider: member.provider,
            agentSessionId: member.providerSessionId,
            error: error instanceof Error ? error.message : String(error),
          })
          loaded.push([{
            messageId: `handoff-unavailable:${handoff.sessionId}:${member.position}`,
            role: 'system',
            content: `${AGENT_DISPLAY_NAMES.get(member.provider)} transcript unavailable`,
            timestamp: member.startedAt,
          }])
        }
      }

      const latest = resolveSessionLineageById(handoff.sessionId)
      if (latest && latest.lineageToken !== handoff.lineageToken && attempt === 0) {
        handoff = latest
        continue
      }

      const composite: SessionLoadMessage[] = []
      for (let index = 0; index < handoff.members.length; index++) {
        const member = handoff.members[index]
        if (index > 0) composite.push(lineageSwitchDivider(handoff.sessionId, handoff.members[index - 1], member))
        composite.push(...loaded[index].map((message) => ({ ...message, sourceProvider: member.provider, sourceSessionId: member.providerSessionId ?? undefined })))
      }
      return limit && composite.length > limit ? composite.slice(-limit) : composite
    }
    return []
  }

  async describeSession(sessionId: string): Promise<SessionDescription> {
    const lineage = resolveSessionLineageById(sessionId)
    if (lineage && !lineage.active.providerSessionId && !workspaceThreadWasMoved(lineage)) return { lineage, meta: null }
    return { lineage, meta: await this.getSessionInfo(sessionId) }
  }


  async sessionInfoOrRecord(sessionId: string): Promise<SessionMeta | null> {
    const meta = await this.getSessionInfo(sessionId) ?? await this.recordedSessionInfo(sessionId)
    if (!meta) return null
    const execution = await readSessionExecution(await organizationOfSession(meta.sessionId), meta.sessionId, '')
    return execution ? { ...meta, execution } : meta
  }

  private async recordedSessionInfo(sessionId: string): Promise<SessionMeta | null> {
    const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
    return record ? sessionMetaFromRecord(record) : null
  }

  async getSessionInfo(sessionId: string): Promise<SessionMeta | null> {
    const handoff = resolveSessionLineageById(sessionId)
    const metadataMember = handoff?.active.providerSessionId
      ? handoff.active
      : handoff?.members.findLast((member) => !!member.providerSessionId)
    const indexedSessionId = metadataMember?.providerSessionId ?? sessionId
    const meta = getIndexedSession(indexedSessionId)
    if (!meta) return null
    if (handoff) {
      meta.sessionId = handoff.sessionId
      meta.provider = handoff.active.provider
      meta.cwd = handoff.active.cwd
    }
    if (workspaceThreadWasMoved(handoff)) {
      const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
      if (record) {
        Object.assign(meta, {
          cwd: record.cwd ?? meta.cwd,
          projectPath: record.projectPath,
          projectRoot: record.projectRoot ?? undefined,
          firstMessage: record.title ?? meta.firstMessage,
          customTitle: record.customTitle,
          isWorktree: record.isWorktree,
          branch: record.branch ?? undefined,
        })
      }
    }
    const active = this.rt.activeSessions.get(sessionId)
    if (active) {
      meta.provider = active.backendId
      const runtimeAgentSessionId = active.agentSessionId ?? indexedSessionId
      const pendingRateLimit = this.rt.rateLimitPark.currentRateLimitEvent(sessionId)
      meta.status = pendingRateLimit
        ? 'rate_limited'
        : active.status === 'completed'
          && this.rt.backendFor(active.backendId).isSessionRunning(runtimeAgentSessionId)
          ? 'running'
          : active.status
      if (pendingRateLimit) {
        meta.rateLimit = { limitType: pendingRateLimit.rateLimitType }
        if (pendingRateLimit.resetsAt !== null) meta.rateLimit.resetsAt = pendingRateLimit.resetsAt * 1000
      }
      meta.currentTurnStartedAt = this.rt.backendFor(active.backendId)
        .getSessionHandle(runtimeAgentSessionId)?.startedAt
      meta.lastTimestamp = new Date(active.lastActivityAt).toISOString()
    }
    return meta
  }

  loadSessionPreview(agentId: AgentId, sessionId: string, projectPath?: string): Promise<SessionPreviewResult> {
    const lineage = resolveSessionLineageById(sessionId)
    if (lineage && lineage.members.length > 1) {
      return this.loadSession(agentId, sessionId, projectPath).then((allMsgs) => {
        const msgs = allMsgs.filter((message) => message.role !== 'reasoning')
        return {
          head: msgs.slice(0, 4),
          tail: msgs.slice(-1),
          totalMessages: msgs.length,
        }
      })
    }
    const member = lineage?.active.providerSessionId
      ? lineage.active
      : lineage?.members.findLast((candidate) => !!candidate.providerSessionId)
    const previewAgentId = member?.provider ?? agentId
    const previewSessionId = member?.providerSessionId ?? sessionId
    const previewProjectPath = member?.cwd || projectPath
    const backend = this.rt.backendFor(previewAgentId)
    if (backend.loadSessionPreview) {
      return backend.loadSessionPreview(previewSessionId, previewProjectPath)
    }
    return backend.loadSession(previewSessionId, previewProjectPath).then((allMsgs) => {
      const msgs = allMsgs.filter((m) => m.role !== 'reasoning')
      return {
        head: msgs.slice(0, 4),
        tail: msgs.slice(-1),
        totalMessages: msgs.length,
      }
    })
  }

  async listPlans(actor: Actor, agentId: AgentId, projectPath: string | undefined, allProjects: boolean): Promise<PlanDescriptor[]> {
    const readsWholeHost = isAnyOrganization(recordScopeOf(actor.principal))
    if (!readsWholeHost || await isPlanIndexComplete(agentId)) return listIndexedPlans(actor, agentId, projectPath, allProjects)
    return this.rt.backendFor(agentId).listPlans(projectPath, allProjects)
  }

  loadPlanContent(agentId: AgentId, sessionId: string, projectPath: string, planToolUseId: string): Promise<string | null> {
    return this.rt.backendFor(agentId).loadPlanContent(sessionId, projectPath, planToolUseId)
  }

  async getThreadGoal(agentId: AgentId, threadId: string): Promise<ThreadGoal | null> {
    const goal = await this.readThreadGoal(agentId, threadId)
    // A host that stopped during a goal turn leaves the goal active, but nothing works on it.
    if (agentId === 'codex' && goal?.status === 'active' && !this.rt.backendFor(agentId).isSessionRunning(threadId)) return { ...goal, status: 'paused' }
    return goal && this.rt.goalHolds.shown(goal)
  }

  private readThreadGoal(agentId: AgentId, threadId: string): Promise<ThreadGoal | null> {
    if (agentId === 'claude-code') return Promise.resolve(this.rt.claudeGoals.get(threadId))
    if (agentId === 'antigravity') return Promise.resolve(this.rt.antigravityGoals.get(threadId))
    const backend = this.rt.backendFor(agentId)
    if (!backend.getThreadGoal) throw new Error(`${agentId} does not support thread goals`)
    return backend.getThreadGoal(threadId)
  }

  async setThreadGoal(agentId: AgentId, request: ThreadGoalSetRequest, origin: { actor?: Actor; permissionMode?: PermissionMode } = {}): Promise<ThreadGoal> {
    if (agentId === 'claude-code') {
      const goal = this.rt.claudeGoals.create(request)
      const sessionId = this.rt.agentSessionToSession.get(request.threadId)
      if (sessionId) this.rt.publish(sessionId, { type: 'goal_updated', goal })
      return goal
    }
    if (agentId === 'antigravity') throw new Error(ANTIGRAVITY_GOAL_CHANGE)
    const backend = this.rt.backendFor(agentId)
    if (!backend.setThreadGoal) throw new Error(`${agentId} does not support thread goals`)
    if (request.status) this.rt.goalHolds.release(request.threadId)
    const { promptFollows, ...change } = request
    const goal = this.rt.goalHolds.changed(await backend.setThreadGoal(change))
    const isHeld = change.status === 'active' && goal.status === 'paused'
    return isHeld && !promptFollows ? this.rt.goalHolds.continueHeld(goal, origin) : goal
  }

  clearThreadGoal(agentId: AgentId, threadId: string): Promise<boolean> {
    if (agentId === 'claude-code') throw new Error('Clearing goals is only supported for Codex sessions')
    if (agentId === 'antigravity') throw new Error(ANTIGRAVITY_GOAL_CHANGE)
    const backend = this.rt.backendFor(agentId)
    if (!backend.clearThreadGoal) throw new Error(`${agentId} does not support thread goals`)
    this.rt.goalHolds.release(threadId)
    return backend.clearThreadGoal(threadId)
  }

  async listPluginCommands(agentId: AgentId, workingDirectory: string, ctx?: IpcContext, seat?: TurnSeat, skillFolders: readonly string[] = [], runtime?: ProviderRuntime): Promise<PluginCommandsResult> {
    const backend = this.rt.backendFor(agentId)
    const workingPath = resolve(resolveHomePath(workingDirectory))
    const otherFolders = [...new Set(skillFolders)].filter((folder) => folder !== workingPath)
    const [result, ...others] = await Promise.all([
      backend.listPluginCommands(workingDirectory, ctx, seat, runtime),
      ...otherFolders.map((folder) => backend.listPluginCommands(folder, undefined, seat, runtime).catch((error) => {
        log.warn('folder_plugin_commands_failed', { agentId, folder, error: error instanceof Error ? error.message : String(error) })
        return { global: [], project: [] }
      })),
    ])
    const projectNames = new Set<string>()
    const project = [result.project, ...others.map((other) => other.project)].flat().filter((command) => {
      if (projectNames.has(command.name)) return false
      projectNames.add(command.name)
      return true
    })
    const aliases = [
      { name: 'review', description: 'Review working-tree changes', kind: 'skill' as const },
      { name: 'review:working-tree', description: 'Review staged, unstaged, and untracked changes', kind: 'skill' as const },
      { name: 'review-guide', description: 'Show a guide to this session’s changes in the conversation', argumentHint: '[focus]', kind: 'skill' as const },
      { name: 'review:branch', description: 'Review the current branch', kind: 'skill' as const },
      { name: 'review:pr', description: 'Review a pull request', argumentHint: 'PR URL', kind: 'skill' as const },
    ]
    const listed: PluginCommandsResult = {
      global: [...aliases, ...result.global.filter((command) => !isRawReviewSkill(command))],
      project: project.filter((command) => !isRawReviewSkill(command)),
    }
    if (result.builtin) listed.builtin = result.builtin.filter((command) => !isRawReviewSkill(command))
    return listed
  }

  async refreshPluginCommands(): Promise<void> {
    await Promise.all([...this.rt.backends.values()].map((backend) => backend.refreshPluginCommands()))
  }

  usageCapableAgents(): AgentId[] {
    return [...this.rt.backends.entries()]
      .filter(([, backend]) => backend.readUsageLimits)
      .map(([agentId]) => agentId)
  }

  readUsageLimits(agentId: AgentId, seat?: TurnSeat, runtime?: ProviderRuntime): Promise<AgentUsageLimits | null> {
    const backend = this.rt.backendFor(agentId)
    return backend.readUsageLimits?.(seat, runtime) ?? Promise.resolve(null)
  }
}
