import { appSignalActionSchema, type AppSignalAction, type AppSignalActionType, type AppSignalActionView, type AppSignalView } from '@solus/contracts/apps'
import type { DraftResult } from '../../../webhooks/lib/webhook-draft'


export interface SignalActionDraft {
  type: AppSignalActionType
  enabled: boolean
  template: string
  sessionId: string
  automationId: string
}

const SIGNAL_ACTION_TYPES: readonly AppSignalActionType[] = ['notify', 'send_to_session', 'run_automation']

export function signalActionTypesFor(signal: Pick<AppSignalView, 'actions'>, actionId: string | null): readonly AppSignalActionType[] {
  const edited = signal.actions.find((action) => action.id === actionId)
  if (edited) return edited.action.type === 'notify' ? ['notify'] : SIGNAL_ACTION_TYPES.filter((type) => type !== 'notify')
  return signal.actions.some(({ action }) => action.type === 'notify') ? SIGNAL_ACTION_TYPES.filter((type) => type !== 'notify') : SIGNAL_ACTION_TYPES
}

const ACTION_TYPE_LABELS = {
  notify: 'Notify me',
  send_to_session: 'Send to a session',
  run_automation: 'Run an automation',
} satisfies { [Type in AppSignalActionType]: string }

export function signalActionTypeLabel(type: AppSignalActionType): string {
  return ACTION_TYPE_LABELS[type]
}

export const SIGNAL_NOTIFY_TEXT = 'The app declares the text of the notification. A signal with no such text gives its description. Your notification settings for Apps decide the alert.'
export const SIGNAL_TEMPLATE_HELP = 'A template takes {{payload.path}}, {{payload}}, {{signal}}, and {{app}}.'
export const SIGNAL_EMPTY_TEMPLATE_TEXT = 'An empty template gives the signal and its payload.'
export const SIGNAL_NEW_SESSION_TEXT = 'To start a new session, run an automation: the automation holds the agent, the model, and the folder.'
export const SIGNAL_PROMPT_WARNING = 'Payload text is not safe: the host marks it as data, but that does not make sure that the agent ignores it.'
export const SIGNAL_AGENT_LIMIT_TEXT = 'An action that starts agent work runs at most 30 times in one hour.'

export function emptySignalActionDraft(type: AppSignalActionType): SignalActionDraft {
  return { type, enabled: true, template: '', sessionId: '', automationId: '' }
}

export function signalActionDraftOf(view: Pick<AppSignalActionView, 'enabled' | 'action'>): SignalActionDraft {
  const draft = { ...emptySignalActionDraft(view.action.type), enabled: view.enabled }
  const { action } = view
  switch (action.type) {
    case 'notify':
      return draft
    case 'send_to_session':
      return { ...draft, template: action.template, sessionId: action.sessionId }
    case 'run_automation':
      return { ...draft, template: action.template, automationId: action.automationId }
  }
}

function refused(error: string): DraftResult<AppSignalAction> {
  return { ok: false, error }
}

export function signalActionOf(draft: SignalActionDraft): DraftResult<AppSignalAction> {
  let candidate: AppSignalAction
  switch (draft.type) {
    case 'notify':
      candidate = { type: 'notify' }
      break
    case 'send_to_session':
      if (!draft.sessionId.trim()) return refused('Give the ID of the session.')
      candidate = { type: 'send_to_session', template: draft.template, sessionId: draft.sessionId.trim() }
      break
    case 'run_automation':
      if (!draft.automationId) return refused('Choose an automation.')
      candidate = { type: 'run_automation', template: draft.template, automationId: draft.automationId }
      break
  }
  const parsed = appSignalActionSchema.safeParse(candidate)
  if (!parsed.success) return refused(parsed.error.issues[0]?.message ?? 'The action is not valid.')
  return { ok: true, value: parsed.data }
}

export function signalActionSummary(action: AppSignalAction, automationName: (automationId: string) => string | undefined = () => undefined): string {
  switch (action.type) {
    case 'notify':
      return 'Notify me'
    case 'send_to_session':
      return `Send to session ${action.sessionId}`
    case 'run_automation':
      return `Run ${automationName(action.automationId) ?? 'an automation'}`
  }
}
