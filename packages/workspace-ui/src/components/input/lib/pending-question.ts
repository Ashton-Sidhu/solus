import { visibleQuestions } from '../../../contexts/workspace/question-submissions'
import { formatAnswer, questionKey } from '@solus/contracts/question-answer'
import type { Prompt, QuestionRequest, Session } from '@solus/contracts/types'

export interface QuestionNoteAnswers {
  [questionKey: string]: string
}

export function pendingQuestionForPrompt(
  session: Session | undefined,
): QuestionRequest | null {
  if (session?.status !== 'awaiting_input') return null

  const request = visibleQuestions(session)[0]
  if (!request || request.expired || (request.kind && request.kind !== 'standard')) return null
  return request.questions.length > 0 ? request : null
}

export function answersForQuestionNote(
  request: QuestionRequest,
  note: string,
): QuestionNoteAnswers {
  const answers: QuestionNoteAnswers = {}
  request.questions.forEach((question, index) => {
    answers[questionKey(question)] = index === 0 ? formatAnswer('', note) : ''
  })
  return answers
}

export function promptHasMoreThanText(prompt: Prompt): boolean {
  return prompt.attachments.length > 0
    || prompt.planRefs.length > 0
    || prompt.workRefs.length > 0
    || prompt.sessionRefs.length > 0
}
