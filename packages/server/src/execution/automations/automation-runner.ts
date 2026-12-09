import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import { chatFolderFor } from '../../workspace'
import { expandHome } from '../../files/host-path'
import { createLogger } from '../../logger'
import { captureServerEvent } from '../../analytics'
import { startRun, attachRunSession, finishRun, creatorKeyOf } from '../../data/automations/automations-store'
import { HOST_ACTOR, unattendedActorFor, type Actor } from '../../admission/actor'
import { LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { withActorScope } from '../seats/acting-identity'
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

export type AutomationWorktreeCreator = (prompt: string, cwd: string, signal: AbortSignal, preferences: ExecutionPreferences, organizationId: string) => Promise<GitCheckout>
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
  done: Promise<void>
}
const activeRuns = new Map<string, ActiveRun>()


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
    run = await startRun(automation.id)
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
  entry.done = executeRun(automation, run, entry, options.context).finally(() => {
    activeRuns.delete(run.id)
    runSettledListener?.()
  })
  return run
}

export async function cancelAutomationRun(automationId: string): Promise<boolean> {
  const entries = [...activeRuns.values()].filter((e) => e.automationId === automationId)
  if (entries.length === 0) return false
  for (const entry of entries) {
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
    const key = await creatorKeyOf(createdBy)
    if (!key) return HOST_ACTOR
    user = { id: parseUserKey(key), displayName: key }
  }
  const actor = unattendedActorFor(user, automation.organizationId ?? LOCAL_ORGANIZATION_ID, 'Automation')
  if (!actor) throw new Error('Only the owner of this host, or a member of the organization of this cloud machine, runs an automation here.')
  return actor
}

async function executeRun(automation: Automation, run: AutomationRun, entry: ActiveRun, context: string | undefined): Promise<void> {
  let actor: Actor
  try {
    if (automation.organizationId && automation.organizationId !== LOCAL_ORGANIZATION_ID) await freshStanding?.()
    actor = await automationActor(automation)
  } catch (err) {
    await finishRun(automation.id, run.id, { status: 'failed', error: err instanceof Error ? err.message : String(err) })
    return
  }
  return withActorScope(actor, () => executeRunAs(automation, run, entry, actor, context))
}

async function executeRunAs(automation: Automation, run: AutomationRun, entry: ActiveRun, actor: Actor, context: string | undefined): Promise<void> {
  const { action } = automation
  const runId = run.id
  let sessionId: string | undefined
  let branch: string | undefined

  try {
    const cwd = action.cwd === NEW_CHAT_DIRECTORY ? chatFolderFor(runId, actor.principal) : expandHome(action.cwd)
    const preferences = automationPreferences(automation)
    let gitContext: GitCheckout | null = null
    if (action.useWorktree) {
      if (!worktreeCreator) throw new Error('The checkout service is not available')
      gitContext = await worktreeCreator(action.prompt, cwd, entry.abort.signal, preferences, automation.organizationId ?? LOCAL_ORGANIZATION_ID)
      if (!gitContext.branch) throw new Error('Created automation worktree has no branch')
      branch = gitContext.branch
    }

    const prompt = prependAutomationRunContext(await composeAutomationPrompt(action), run, context)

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
    await attachRunSession(automation.id, runId, sessionId, branch, gitContext?.worktreePath)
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
    if (entry.cancelled) {
      await finishRun(automation.id, runId, { status: 'cancelled', sessionId, branch })
      log.info('automation_run_cancelled', { automationId: automation.id, runId })
      return
    }
    await finishRun(automation.id, runId, {
      status: 'failed',
      sessionId,
      branch,
      error: String(err?.message ?? err),
    })
    log.error('automation_run_failed', { automationId: automation.id, runId, error: err instanceof Error ? err.message : String(err) })
    captureServerEvent('automation_run_failed', {})
  }
}
