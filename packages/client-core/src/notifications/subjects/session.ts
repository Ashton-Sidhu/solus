import { isEventOn, type PermissionAsk, type QuestionAsk } from '@solus/contracts/notifications'
import type { SessionRequestAnswer } from '@solus/contracts/session-exchange'
import type { HostApi } from '../../host-api'
import { shareRoleLabel } from '../../share-role-label'
import type { NotificationAction, SubjectModule } from './subject-module'

export const sessionSubject: SubjectModule<'session'> = {
  target: ({ subject }) => subject,
  headline({ facts }) {
    switch (facts.kind) {
      case 'session.answer_requested': return facts.request.kind === 'permission' ? 'Waiting for your approval' : 'Waiting for your answer'
      case 'session.approval_requested': return 'Waiting for your approval'
      case 'session.question_asked': return 'Waiting for your answer'
      case 'session.plan_ready': return 'Plan ready'
      case 'session.failed': return 'Run failed'
      case 'session.finished': return 'Run finished'
      case 'session.shared': return `Shared with you · ${shareRoleLabel(facts.role)}`
      case 'session.unshared': return 'Removed your access'
    }
  },
  actions({ ask }) {
    if (!ask || !isEventOn('session', ask)) return []
    const { subject: { sessionId, requestId }, facts } = ask
    switch (facts.kind) {
      case 'session.answer_requested':
      case 'session.approval_requested':
      case 'session.question_asked': {
        if (!requestId) return []
        const { request } = facts
        const answer: AnswerRequest = (api, sent) => answerRequest(api, sessionId, requestId, sent)
        return request.kind === 'permission' ? permissionActions(request, answer) : questionActions(request, answer)
      }
      case 'session.plan_ready':
        return facts.holdsRun ? [{ id: 'approve-plan', label: 'Approve plan', primary: true, run: (api) => approvePlan(api, sessionId) }] : []
      default:
        return []
    }
  },
}

type AnswerRequest = (api: HostApi, answer: SessionRequestAnswer) => Promise<void>

async function answerRequest(api: HostApi, sessionId: string, requestId: string, answer: SessionRequestAnswer): Promise<void> {
  if (!await api.answerSessionRequest(sessionId, requestId, answer)) throw new Error('You cannot answer this request.')
}

async function approvePlan(api: HostApi, sessionId: string): Promise<void> {
  const { decided } = await api.decidePendingPlan(sessionId, 'approve')
  if (!decided) throw new Error('This plan no longer waits for a decision.')
}

function permissionActions({ options, takesFeedback }: PermissionAsk, answer: AnswerRequest): NotificationAction[] {
  const firstAllowed = options.find((option) => option.kind === 'allow')
  return options.map((option) => {
    const action: NotificationAction = {
      id: `option:${option.id}`,
      label: option.label,
      run: (api, feedback) => answer(api, feedback
        ? { kind: 'permission', optionId: option.id, feedback }
        : { kind: 'permission', optionId: option.id }),
    }
    if (option === firstAllowed) action.primary = true
    if (option.kind === 'deny' && takesFeedback) action.input = 'optional-text'
    return action
  })
}

function questionActions({ answer: question }: QuestionAsk, answer: AnswerRequest): NotificationAction[] {
  if (!question) return []
  const { key, options, multiSelect } = question
  const send = (api: HostApi, text: string) => answer(api, { kind: 'question', answers: { [key]: text } })
  const choices = multiSelect ? [] : options.map((option, index): NotificationAction => ({ id: `choice:${index}`, label: option, run: (api) => send(api, option) }))
  return [{ id: 'answer', label: 'Answer', primary: true, input: 'text', run: send }, ...choices]
}
