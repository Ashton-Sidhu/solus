import type {
  AppAttention,
  AppCallView,
  AppCaller,
  AppScheduleView,
  AppState,
  AppSummary,
  AppUi,
  AppVersionState,
  AppWebhookView,
} from '@solus/contracts/apps'
import type { AppHostStatus } from '../../../contexts/apps/apps.store.svelte'
import type { AppManageSection } from '../../../contexts/workspace/routing/route-registry'
import { relativeTime, triggerSummary } from '../../automations/lib/automation-format'


export interface AppSurfaceFacts {
  hostPresent: boolean
  hostStatus: AppHostStatus | null
  app: AppSummary | undefined
  state: AppState | undefined
  stateError: string | null
  ui: AppUi | null | undefined
  uiError: string | null
}

export type AppSurfacePhase =
  | { kind: 'host-gone' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'no-version'; detail: string }
  | { kind: 'no-ui' }
  | { kind: 'frame'; state: AppState; ui: AppUi }

export const APP_HOST_GONE_TEXT = 'The host of this app is not connected.'
export const APP_MISSING_TEXT = 'This host has no app with this name.'
export const APP_NO_VERSION_TEXT = 'No version of this app is active. Deploy a revision in Versions on the Manage page.'
export const APP_STOPPED_TEXT = 'Start the app. While it is stopped, no operation runs, no schedule fires, and no run continues.'
export const APP_NO_UI_TEXT = 'An agent, a schedule, a webhook, or a workflow calls its operations. The Manage page shows what it does.'

export function failedVersionDetail(app: AppSummary): string {
  return app.attention.find((item) => item.kind === 'version-failed')?.detail ?? APP_NO_VERSION_TEXT
}

export function appSurfacePhase(facts: AppSurfaceFacts): AppSurfacePhase {
  if (!facts.hostPresent) return { kind: 'host-gone' }
  const { app, state } = facts
  if (!app) {
    if (facts.hostStatus === 'ready') return { kind: 'error', message: APP_MISSING_TEXT }
    if (facts.hostStatus === 'unavailable') return { kind: 'error', message: 'This host did not answer with its apps.' }
    return { kind: 'loading' }
  }
  if (app.activeVersion === null) return { kind: 'no-version', detail: failedVersionDetail(app) }
  if (!app.hasUi) return { kind: 'no-ui' }
  if (!state) return facts.stateError ? { kind: 'error', message: facts.stateError } : { kind: 'loading' }
  if (facts.ui === undefined) return facts.uiError ? { kind: 'error', message: facts.uiError } : { kind: 'loading' }
  return facts.ui ? { kind: 'frame', state, ui: facts.ui } : { kind: 'no-ui' }
}

export type AppSurfaceView = 'app' | 'manage'

export function appSurfaceView(requested: 'manage' | undefined, app: Pick<AppSummary, 'hasUi'> | undefined): AppSurfaceView {
  if (requested === 'manage') return 'manage'
  return app && !app.hasUi ? 'manage' : 'app'
}

export function showsAppViews(phase: AppSurfacePhase, app: AppSummary | undefined): app is AppSummary {
  return app !== undefined && phase.kind !== 'host-gone'
}

export interface AppProblem {
  kind: Exclude<AppAttention['kind'], 'stopped'>
  detail: string
  tone: 'error' | 'warning'
  section: AppManageSection
  action: string
  runId?: string
}

const PROBLEM_FIXES = {
  'version-failed': { tone: 'error', section: 'versions', action: 'Open Versions' },
  'schedule-failed': { tone: 'error', section: 'schedules', action: 'Open Schedules' },
  'workflow-failed': { tone: 'error', section: 'workflows', action: 'Open Workflows' },
  'workflow-stale': { tone: 'warning', section: 'workflows', action: 'Open Workflows' },
  'secret-missing': { tone: 'warning', section: 'secrets', action: 'Set in Secrets' },
} as const satisfies { [Kind in AppProblem['kind']]: Pick<AppProblem, 'tone' | 'section' | 'action'> }

export function appProblems(app: Pick<AppSummary, 'attention'>): AppProblem[] {
  return app.attention.flatMap((item) => {
    if (item.kind === 'stopped') return []
    const problem: AppProblem = { kind: item.kind, detail: item.detail, ...PROBLEM_FIXES[item.kind] }
    if (item.runId) problem.runId = item.runId
    return [problem]
  })
}

export function problemsTone(problems: readonly AppProblem[]): AppProblem['tone'] | null {
  if (problems.length === 0) return null
  return problems.some((problem) => problem.tone === 'error') ? 'error' : 'warning'
}

export function problemsLabel(count: number): string {
  return count === 1 ? '1 problem' : `${count} problems`
}

export function manageToggleHint(input: { isManage: boolean; shortcut: string; problemCount: number }): string {
  const action = input.isManage ? 'Back to the app' : 'Manage'
  const key = input.shortcut ? ` (${input.shortcut})` : ''
  const problems = input.problemCount > 0 ? ` · ${problemsLabel(input.problemCount)}` : ''
  return `${action}${key}${problems}`
}

export function versionLabel(version: number | null): string {
  return version === null ? 'No version' : `v${version}`
}

const VERSION_STATE_LABELS = {
  building: 'Building',
  active: 'Active',
  superseded: 'Not active',
  failed: 'Failed',
} satisfies { [State in AppVersionState]: string }

export function versionStateLabel(state: AppVersionState): string {
  return VERSION_STATE_LABELS[state]
}

export function appTime(at: number | null, nowMs = Date.now()): string {
  return at === null ? '' : relativeTime(new Date(at).toISOString(), nowMs)
}

export function scheduleTriggerText(schedule: Pick<AppScheduleView, 'trigger'>): string {
  return triggerSummary(schedule.trigger)
}

export function callerText(caller: AppCaller, webhooks: readonly AppWebhookView[] = []): string {
  switch (caller.kind) {
    case 'ui':
      return 'The UI'
    case 'agent':
      return 'An agent'
    case 'schedule':
      return `Schedule ${caller.name}`
    case 'webhook': {
      const name = webhooks.find((webhook) => webhook.webhookId === caller.webhookId)?.name
      return name ? `Webhook ${name}` : 'A webhook'
    }
    case 'workflow':
      return caller.step ? `Step ${caller.step} of ${caller.workflow}` : `Run of ${caller.workflow}`
    case 'model':
      return 'A model call'
  }
}

const CALL_OUTCOME_LABELS = {
  running: 'Running',
  ok: 'OK',
  failed: 'Failed',
} satisfies { [Outcome in AppCallView['outcome']]: string }

export function callOutcomeLabel(outcome: AppCallView['outcome']): string {
  return CALL_OUTCOME_LABELS[outcome]
}

export function webhookRunText(webhook: Pick<AppWebhookView, 'run'>): string {
  return `Runs ${webhook.run}`
}

export function appDeleteConfirmText(app: Pick<AppSummary, 'name' | 'project'>): string {
  const folder = app.project ? ` Its project folder ${app.project} is removed from the host.` : ''
  return `Delete the app "${app.name}"? Its data, its repository, its schedules, its secrets, and its webhooks are deleted.${folder} You cannot get them back.`
}

export const APP_SOURCE_TEXT = 'Ask an agent to change this app: it calls checkout_app, save_app, and deploy_app.'
