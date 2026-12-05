import type { Prompt, PromptDelivery, Session } from '@solus/contracts/types'

export interface PermissionFeedbackTarget {
  questionId: string
  denyOptionId: string
}

export function permissionForFeedback(session: Session | undefined): PermissionFeedbackTarget | null {
  const request = session?.permissionQueue[0]
  if (!request || request.expired || !request.supportsFeedback) return null
  const deny = request.options.find((option) => option.kind === 'deny')
  return deny ? { questionId: request.questionId, denyOptionId: deny.optionId } : null
}

export function isTextOnly(prompt: Prompt): boolean {
  return prompt.attachments.length === 0 && prompt.planRefs.length === 0 && prompt.workRefs.length === 0 && prompt.sessionRefs.length === 0
}

export type PromptSendPath = 'background' | 'plan-feedback' | 'question-answer' | 'permission-feedback' | 'dispatch'

export function promptSendPath(state: {
  background: boolean
  delivery: PromptDelivery | undefined
  hasPendingPlan: boolean
  hasPendingQuestion: boolean
  hasFeedbackTarget: boolean
  hasTargetTab: boolean
}): PromptSendPath {
  if (state.background) return 'background'
  if (state.delivery === 'queue') return 'dispatch'
  if (state.hasPendingPlan) return 'plan-feedback'
  if (state.hasPendingQuestion && state.hasTargetTab) return 'question-answer'
  if (state.hasFeedbackTarget && state.hasTargetTab) return 'permission-feedback'
  return 'dispatch'
}
