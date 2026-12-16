import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { chatFolderFor } from '../../workspace'
import { resolveHomePath } from '../../platform/paths'
import { runAutomationGate } from './automation-gate'
import { createLogger } from '../../logger'
import { captureServerEvent } from '../../analytics'
import type { SessionRuntime } from '../session-runtime'
import type { QueuedRequest } from '../sessions/session-request-queue'
import { markTargetDelivery, queueAutomationTarget, targetForOwner } from './target-delivery'
import { unfinishedTargetRuns, startRun, attachRunSession, finishRun, creatorKeyOf, loadAutomation, automationHomeOf } from '../../data/automations/automations-store'
import { HOST_ACTOR, unattendedActorFor, type Actor } from '../../admission/actor'
import { LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { withActorScope } from '../seats/acting-identity'
import { isHostUserKey } from '../../host/host-user'
import { parseUserKey, type User } from '@solus/contracts/user'
import { DEFAULT_EXECUTION_PREFERENCES, type ExecutionPreferences } from '@solus/contracts/settings'
import { composeAutomationPrompt } from './compose-prompt'
import type { Automation, AutomationRun, AgentId, GitCheckout, ReasoningEffort } from '@solus/contracts/types'

const log = createLogger('automations', 'automation-runner.ts')

export type AutomationBackgroundSessionDispatcher = (opts: {
  prompt: string
  organizationId: string
  automationId: string
  automationName: string
  runId: string
  provider: AgentId
  modelId: string | null
  reasoningEffort: ReasoningEffort
  fastMode?: boolean
  cwd: string
  gitContext?: GitCheckout | null
  abortSignal?: AbortSignal
  executionPreferences?: ExecutionPreferences
  actor: Actor
}) => Promise<{ sessionId: string; done: Promise<{ output?: string }> }>

let backgroundSessionDispatcher: AutomationBackgroundSessionDispatcher | null = null
export function setAutomationBackgroundSessionDispatcher(dispatcher: AutomationBackgroundSessionDispatcher): void {
  backgroundSessionDispatcher = dispatcher
}

export type AutomationWorktreeCreator = (prompt: string, cwd: string, signal: AbortSignal, preferences: ExecutionPreferences, organizationId: string, skipModelNaming: boolean) => Promise<GitCheckout>
let freshStanding: (() => Promise<void>) | null = null
export function setAutomationStandingReader(read: () => Promise<void>): void {
  freshStanding = read
}

let worktreeCreator: AutomationWorktreeCreator | null = null
export function setAutomationWorktreeCreator(creator: AutomationWorktreeCreator): void {
  worktreeCreator = creator
}



interface ActiveRun {
  automationId: string
  abort: AbortController
  cancelled: boolean
  target?: QueuedRequest
  done: Promise<void>
}
const activeRuns = new Map<string, ActiveRun>()
let runtime: SessionRuntime | undefined

export function connectAutomationTargets(rt: SessionRuntime): void {
  runtime = rt
  for (const run of unfinishedTargetRuns()) {
    if (activeRuns.has(run.id)) continue
    const target = run.targetSessionId && rt.scheduler.requestQueue.get(run.targetSessionId)?.find(item =>
      item.run.automationId === run.automationId && item.run.runId === run.id)
    if (!target) {
      void finishRun(run.automationId, run.id, { status: 'failed', error: 'The host restarted before it could confirm delivery. Check the session history.' })
      continue
    }
    const completion = Promise.withResolvers<void>()
    target.resolve = completion.resolve
    target.reject = completion.reject
    const entry: ActiveRun = { automationId: run.automationId, abort: new AbortController(), cancelled: false, target, done: Promise.resolve() }
    activeRuns.set(run.id, entry)
    markTargetDelivery(target.run, true)
    entry.done = completion.promise.then(
      () => finishRun(run.automationId, run.id, { status: entry.cancelled ? 'cancelled' : 'succeeded' }),
      error => finishRun(run.automationId, run.id, { status: entry.cancelled || wasCancelled(error) ? 'cancelled' : 'failed', error: String(error) }),
    ).finally(() => {
      activeRuns.delete(run.id)
      runSettledListener?.()
    })
  }
}

function wasCancelled(error: Error): boolean {
  return ['Cancelled by user', 'Interrupted', 'Rate-limited prompts stopped'].includes(error.message)
}

export function blocksSchedule(automationId: string): boolean {
  if (pendingTriggers.has(automationId)) return true
  for (const entry of activeRuns.values()) {
    if (entry.automationId === automationId) return !entry.target
  }
  return false
}

export function retryTarget(automation: Automation): boolean {
  const entry = automation.lastRunId && activeRuns.get(automation.lastRunId)
  if (!entry || !entry.target) return false
  if (entry.target.sessionId === automation.action.targetSessionId && automation.lastRunQueued) {
    void runtime?.scheduler.deliverAutomation(entry.target).catch(error => {
      log.error('automation_retry_failed', { automationId: automation.id, error: String(error) })
    })
  }
  return true
}


const pendingTriggers = new Set<string>()
let updatesPaused = false

export function setAutomationUpdatesPaused(paused: boolean): void { updatesPaused = paused }


let runSettledListener: (() => void) | null = null
export function setAutomationRunSettledListener(listener: (() => void) | null): void { runSettledListener = listener }
export function hasAutomationWork(): boolean { return pendingTriggers.size > 0 || activeRuns.size > 0 }
export function automationUpdatesPaused(): boolean { return updatesPaused }

export function hasActiveRun(automationId: string): boolean {
  if (pendingTriggers.has(automationId)) return true
  for (const entry of activeRuns.values()) {
    if (entry.automationId === automationId) return true
  }
  return false
}

function prependAutomationRunContext(prompt: string, run: AutomationRun, context: string | undefined): string {
  const header = [
    'This is an automation run.',
    `Automation run id: ${run.id}`,
    `Automation started at: ${run.startedAt}`,
  ].join('\n')

  const body = prompt ? `${header}\n\n${prompt}` : header
  return context ? `${body}\n\n[Webhook context]\n${context}` : body
}

export interface AutomationRunOptions {
  scheduled?: boolean
  context?: string
}

export async function triggerAutomationRun(automation: Automation, options: AutomationRunOptions = {}): Promise<AutomationRun> {
  if (updatesPaused) throw new Error('This host is waiting to update Solus. Cancel the update to start an automation.')
  if (hasActiveRun(automation.id)) {
    throw new Error(`Automation "${automation.name}" already has a run in progress.`)
  }
  pendingTriggers.add(automation.id)
  let run: AutomationRun
  try {
    run = await startRun(automation.id, automation.action.targetSessionId)
  } finally {
    pendingTriggers.delete(automation.id)
  }
  const entry: ActiveRun = {
    automationId: automation.id,
    abort: new AbortController(),
    cancelled: false,
    done: Promise.resolve(),
  }
  activeRuns.set(run.id, entry)
  entry.done = executeRun(automation, run, entry, options).finally(() => {
    activeRuns.delete(run.id)
    runSettledListener?.()
  })
  return run
}

export async function cancelAutomationRun(automationId: string): Promise<boolean> {
  const entries = [...activeRuns.values()].filter((e) => e.automationId === automationId)
  if (entries.length === 0) return false
  for (const entry of entries) {
    if (entry.target) {
      const target = entry.target
      if (target.cancelTurn && runtime?.activeRunRequests.get(target.sessionId)?.runId === target.run.runId) target.cancelTurn()
      else if (!runtime?.scheduler.cancelQueued(target.sessionId, target.queueId)) {
        throw new Error('The prompt is being delivered. Check the session before stopping it.')
      }
    }
    entry.cancelled = true
    entry.abort.abort()
  }
  await Promise.all(entries.map((e) => e.done.catch(() => {})))
  return true
}

function automationPreferences(automation: Automation): ExecutionPreferences {
  return automation.executionPreferences?.preferences ?? DEFAULT_EXECUTION_PREFERENCES
}

async function automationActor(automation: Automation): Promise<Actor> {
  const { createdBy } = automation
  let user: User | null = createdBy.kind === 'user' ? createdBy.user
    : (createdBy.kind === 'agent' || createdBy.kind === 'automation') && createdBy.for ? createdBy.for
    : null
  if (!user) {
    const key = automation.action.gateScript || automation.action.targetSessionId ? automationHomeOf(automation.id)?.ownerKey : await creatorKeyOf(createdBy)
    if (!key && automation.action.gateScript) throw new Error('Cannot identify the owner of the pre-run script.')
    if (!key || isHostUserKey(key)) return HOST_ACTOR
    user = { id: parseUserKey(key), displayName: key }
  }
  const actor = unattendedActorFor(user, automation.organizationId ?? LOCAL_ORGANIZATION_ID, 'Automation')
  if (!actor) throw new Error('Only the owner of this host, or a member of the organization of this cloud machine, runs an automation here.')
  return actor
}

async function executeRun(automation: Automation, run: AutomationRun, entry: ActiveRun, options: AutomationRunOptions): Promise<void> {
  let actor: Actor
  try {
    if (automation.organizationId && automation.organizationId !== LOCAL_ORGANIZATION_ID) await freshStanding?.()
    actor = await automationActor(automation)
  } catch (err) {
    await finishRun(automation.id, run.id, { status: 'failed', error: err instanceof Error ? err.message : String(err) })
    return
  }
  const gate = options.scheduled ? automation.action.gateScript?.trim() : undefined
  return withActorScope(actor, () => executeRunAs(automation, run, entry, actor, options.context, gate))
}

async function createRunCheckout(automation: Automation, cwd: string, signal: AbortSignal, preferences: ExecutionPreferences, skipModelNaming: boolean): Promise<GitCheckout> {
  if (!worktreeCreator) throw new Error('The checkout service is not available')
  const checkout = await worktreeCreator(automation.action.prompt, cwd, signal, preferences, automation.organizationId ?? LOCAL_ORGANIZATION_ID, skipModelNaming)
  if (!checkout.branch || !checkout.worktreePath) throw new Error('The automation checkout has no branch or path.')
  return checkout
}

async function shouldStartSession(automation: Automation, script: string, cwd: string, signal: AbortSignal): Promise<boolean> {
  if ((await loadAutomation(automation.id))?.updatedAt !== automation.updatedAt) return false
  const passed = await runAutomationGate(automation.id, script, cwd, automation.action.gateTimeoutSeconds ?? 60, signal)
  const saved = await loadAutomation(automation.id)
  signal.throwIfAborted()
  return passed && saved?.updatedAt === automation.updatedAt
}

async function prepareRun(automation: Automation, runId: string, actor: Actor, signal: AbortSignal, preferences: ExecutionPreferences, gated: boolean) {
  const { action } = automation
  if (action.targetSessionId) {
    if (!runtime || runtime.sessionSync?.newerCopyOf(action.targetSessionId)) throw new Error('The target session is not current on this host.')
    const target = targetForOwner(automation.id, action.targetSessionId, actor)
    return { cwd: resolveHomePath(target.cwd), gitContext: null }
  }
  const cwd = action.cwd === NEW_CHAT_DIRECTORY ? chatFolderFor(runId, actor.principal) : resolveHomePath(action.cwd)
  const gitContext = action.useWorktree ? await createRunCheckout(automation, cwd, signal, preferences, gated) : null
  return { cwd, gitContext }
}

async function deliverTarget(automation: Automation, run: AutomationRun, entry: ActiveRun, actor: Actor, sessionId: string, cwd: string, prompt: string) {
  if (!runtime) throw new Error('The session service is unavailable.')
  const queued = await queueAutomationTarget(runtime, automation, run, sessionId, cwd, prompt, actor, entry.abort.signal)
  entry.target = queued.entry
  try {
    markTargetDelivery(queued.entry.run, true)
    if (entry.cancelled) runtime.scheduler.cancelQueued(sessionId, queued.entry.queueId)
    else await runtime.scheduler.deliverAutomation(queued.entry)
  } catch (error) {
    runtime.scheduler.cancelQueued(sessionId, queued.entry.queueId)
    throw error
  }
  await queued.done
  await finishRun(automation.id, run.id, { status: entry.cancelled ? 'cancelled' : 'succeeded', sessionId })
}

async function executeRunAs(automation: Automation, run: AutomationRun, entry: ActiveRun, actor: Actor, context: string | undefined, gate: string | undefined): Promise<void> {
  const { action } = automation
  const runId = run.id
  let sessionId: string | undefined
  let branch: string | undefined
  let worktreePath: string | undefined

  try {
    const preferences = automationPreferences(automation)
    const { cwd, gitContext } = await prepareRun(automation, runId, actor, entry.abort.signal, preferences, !!gate)
    branch = gitContext?.branch ?? undefined
    worktreePath = gitContext?.worktreePath ?? undefined
    if (gate && !await shouldStartSession(automation, gate, worktreePath ?? cwd, entry.abort.signal)) {
      await finishRun(automation.id, runId, { status: 'skipped', branch, worktreePath })
      return
    }

    const prompt = prependAutomationRunContext(await composeAutomationPrompt(action), run, context)

    entry.abort.signal.throwIfAborted()
    if (action.targetSessionId) {
      sessionId = action.targetSessionId
      await deliverTarget(automation, run, entry, actor, sessionId, cwd, prompt)
      return
    }
    if (!backgroundSessionDispatcher) {
      throw new Error('Isolated automations require the app to be running with an active control plane.')
    }
    const session = await backgroundSessionDispatcher({
      prompt,
      organizationId: automation.organizationId ?? LOCAL_ORGANIZATION_ID,
      automationId: automation.id,
      automationName: automation.name,
      runId,
      provider: action.agentProvider,
      modelId: action.modelId,
      reasoningEffort: action.reasoningEffort,
      fastMode: action.fastMode,
      cwd,
      gitContext,
      abortSignal: entry.abort.signal,
      executionPreferences: preferences,
      actor,
    })
    sessionId = session.sessionId
    attachRunSession(automation.id, runId, sessionId, branch, worktreePath)
    const { output } = await session.done

    if (entry.cancelled) {
      await finishRun(automation.id, runId, { status: 'cancelled', output, sessionId, branch })
      log.info('automation_run_cancelled', { automationId: automation.id, runId })
      return
    }

    await finishRun(automation.id, runId, {
      status: 'succeeded',
      output,
      sessionId,
      branch,
    })
    log.info('automation_run_succeeded', { automationId: automation.id, runId, sessionId })
    captureServerEvent('automation_run_succeeded', {})
  } catch (err: any) {
    if (entry.cancelled || (entry.target && err instanceof Error && wasCancelled(err))) {
      await finishRun(automation.id, runId, { status: 'cancelled', sessionId, branch, worktreePath })
      log.info('automation_run_cancelled', { automationId: automation.id, runId })
      return
    }
    await finishRun(automation.id, runId, {
      status: 'failed',
      sessionId,
      branch,
      worktreePath,
      error: String(err?.message ?? err),
    })
    log.error('automation_run_failed', { automationId: automation.id, runId, error: err instanceof Error ? err.message : String(err) })
    captureServerEvent('automation_run_failed', {})
  }
}
