import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { QuestionRequest, Session } from '@solus/contracts/types'

const submissions = new SvelteMap<Session, SvelteSet<string>>()

export function beginQuestionSubmission(session: Session, questionId: string): (() => void) | null {
  let sending = submissions.get(session)
  if (sending?.has(questionId)) return null
  if (!sending) {
    sending = new SvelteSet()
    submissions.set(session, sending)
  }
  sending.add(questionId)
  return () => {
    sending.delete(questionId)
    if (!sending.size) submissions.delete(session)
  }
}

export function visibleQuestions(session: Session): QuestionRequest[] {
  const questions = session.questionQueue
  if (!questions.length) return questions
  const sending = submissions.get(session)
  return sending ? questions.filter((question) => !sending.has(question.questionId)) : questions
}
