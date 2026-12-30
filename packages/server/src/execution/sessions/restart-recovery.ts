import { RunLedger, type ActiveRuns, type RestartRun } from '../../data/sessions/run-ledger'
import { restartAuthority, restartContinuationPrompt, restartContinuationError, restartRecoveryEnabled } from './restart-continuation'
import { hostUser } from '../../host/host-user'
import { type QueuedRequest } from './session-request-queue'
import { createLogger } from '../../logger'
import { settledSessionIds } from '../../data/sessions/session-lifecycle'
import { sessionIsOrganizationWork } from '../../data/sessions/session-records'
import { getIndexedSession } from '../../db/session-indexer'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import type { NormalizedEvent, PromptOptions, SessionRunInput } from '@solus/contracts/types'
import { HOST_ACTOR, type Actor } from '../../admission/actor'
import type { SessionRuntime, SessionRunRequest } from '../session-runtime'

const log = createLogger('SessionRuntime', 'restart-recovery.ts')

function optionsToResend(request: SessionRunRequest): PromptOptions | undefined {
  if (request.exchangeIds?.length || request.reportExchangeIds?.length) return undefined
  return { ...request.options }
}

export class RestartRecovery {
  readonly restartRuns: ActiveRuns | undefined
  private readonly interruptedRuns: RestartRun[]

  constructor(private readonly rt: SessionRuntime, runLedger: RunLedger | undefined) {
    this.restartRuns = runLedger?.activeRuns
    this.interruptedRuns = this.restartRuns?.list() ?? []
  }

  saveRestartRun(request: SessionRunRequest, isOrganizationWork: boolean, state: 'starting' | 'running' = 'starting'): void {
    if (!this.restartRuns || this.rt.isShuttingDown || !restartRecoveryEnabled() || isOrganizationWork
      || request.delegation || request.options.sender?.kind === 'automation' || request.options.sender?.kind === 'service') return
    const authority = restartAuthority(request.actor)
    if (request.input.agentSessionId && getIndexedSession(request.input.agentSessionId)?.delegation) return
    if (!authority) return
    const clientPromptId = request.options.clientPromptId?.startsWith('restart:')
      ? this.restartRuns.get(request.sessionId)?.clientPromptId : request.options.clientPromptId
    this.restartRuns.save({
      sessionId: request.sessionId, runId: request.runId!, input: request.input, state,
      author: request.actor?.user ?? null, authority,
      prompt: request.options.displayPrompt ?? request.options.prompt,
      options: state === 'starting' ? optionsToResend(request) : undefined,
      issueId: request.options.issueId, queueId: request.servedQueueId, backgroundTools: [],
      clientPromptId,
    })
  }

  async restoreMovedCheckouts(): Promise<void> {
    await this.rt.sessionCheckouts.restoreMovedCheckouts()
      .catch((error) => log.warn('moved_checkouts_restore_failed', { error: String(error) }))
  }

  async recoverSessionsAfterRestart(): Promise<void> {
    if (!this.restartRuns || this.rt.isShuttingDown) return
    for (const saved of this.interruptedRuns.splice(0)) {
      if (this.restartRuns.get(saved.sessionId)?.runId !== saved.runId) continue
      if (!restartRecoveryEnabled()) {
        this.restartRuns.remove(saved.sessionId, saved.runId)
        continue
      }
      const clientPromptId = `restart:${saved.runId}`
      if (this.rt.scheduler.requestQueue.hasPrompt(saved.sessionId, clientPromptId)) {
        if (saved.queueId) this.rt.scheduler.requestQueue.remove(saved.sessionId, saved.queueId)
        continue
      }
      if (saved.state === 'awaiting_input') {
        this.restartRuns.remove(saved.sessionId, saved.runId)
        log.info('restart_continuation_skipped_awaiting_input', { sessionId: saved.sessionId, sourceRunId: saved.runId })
        continue
      }
      const settled = await settledSessionIds([saved.sessionId])
      if (settled.has(saved.sessionId) || this.rt.isShuttingDown) {
        this.restartRuns.remove(saved.sessionId, saved.runId)
        continue
      }
      if (await sessionIsOrganizationWork(saved.sessionId)) {
        this.restartRuns.remove(saved.sessionId, saved.runId)
        continue
      }
      const lineage = resolveSessionLineageById(saved.sessionId)?.active
      const error = restartContinuationError(saved, hostUser(), lineage)
      if (this.restartRuns.get(saved.sessionId)?.runId !== saved.runId) continue
      if (saved.state !== 'delivering' && !this.restartRuns.claim(saved)) continue
      this.queueRestartContinuation(saved, error)
    }
  }

  private queueRestartContinuation(saved: RestartRun, error?: string): void {
    const prompt = saved.options ? saved.prompt : restartContinuationPrompt(saved)
    const clientPromptId = `restart:${saved.runId}`
    const actor: Actor = saved.author === null ? HOST_ACTOR : {
      principal: { kind: 'owner', via: 'local', deviceId: null, deviceLabel: 'Host restart recovery', expiresAt: null }, user: saved.author,
    }
    const input: SessionRunInput = { ...saved.input, forked: saved.options ? saved.input.forked : false,
      agentSessionId: saved.input.agentSessionId, permissionMode: this.rt.sessionPermissionModes.get(saved.sessionId) ?? saved.input.permissionMode }
    const entry: QueuedRequest = {
      queueId: crypto.randomUUID(), sessionId: saved.sessionId, prompt, enqueuedAt: Date.now(), reason: 'busy',
      held: !!error, error, author: saved.author ?? undefined, revision: 0,
      run: { sessionId: saved.sessionId, target: { kind: 'session', sessionId: saved.sessionId }, input,
        runId: crypto.randomUUID(), tools: [], actor,
        options: saved.options ? { ...saved.options, clientPromptId } : { prompt, displayPrompt: prompt, clientPromptId, promptSource: 'agent', issueId: saved.issueId } },
      resolve() {}, reject() {},
    }
    try {
      this.rt.scheduler.requestQueue.enqueue(entry, 'first')
      if (saved.queueId) this.rt.scheduler.requestQueue.remove(saved.sessionId, saved.queueId)
      this.rt.scheduler.publishQueue(saved.sessionId)
      log.info('restart_continuation_queued', { sessionId: saved.sessionId, sourceRunId: saved.runId, held: !!error })
      if (!error) this.rt.scheduler.processQueueForSession(saved.sessionId)
    } catch (saveError) {
      log.error('restart_continuation_save_failed', { sessionId: saved.sessionId, error: String(saveError) })
      throw saveError
    }
  }

  recordRestartToolEvent(sessionId: string, event: NormalizedEvent): void {
    switch (event.type) {
      case 'tool_call_complete':
        if (!event.outcome && !event.completedAtMs) return
        break
      case 'tool_call':
      case 'tool_result':
      case 'subagent_report':
        break
      default:
        return
    }
    if (!this.restartRuns || this.rt.isShuttingDown || !restartRecoveryEnabled()) return
    const restartRun = this.restartRuns.get(sessionId)
    if (!restartRun) return
    const toolId = 'toolUseId' in event ? event.toolUseId : event.toolId
    if (event.type === 'tool_call') {
      if (restartRun.backgroundTools.some((tool) => tool.toolId === toolId)) return
      if (restartRun.backgroundTools.length >= 32) restartRun.moreToolsRunning = true
      else restartRun.backgroundTools.push({ toolId: event.toolId, name: event.isSubagent ? `Child agent (${event.subagentType ?? event.toolName})` : event.toolName })
    } else {
      if (event.type === 'tool_result' && event.isAsyncLaunch) return
      const index = restartRun.backgroundTools.findIndex((tool) => tool.toolId === toolId)
      if (index === -1) return
      restartRun.backgroundTools.splice(index, 1)
    }
    this.restartRuns.save(restartRun)
  }
}
