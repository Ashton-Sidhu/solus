import { ANSWER_REMARK_SEPARATOR, chosenLabels } from '@solus/contracts/question-answer'
import type { QuestionItem } from '@solus/contracts/types'

function otherFieldId(question: QuestionItem): string | null {
  return question.id && question.options.length > 0 ? `${question.id}_other` : null
}

export function foldOtherFields(questions: QuestionItem[]): QuestionItem[] {
  const folded = new Set(questions.map(otherFieldId).filter((id) => id !== null))
  return questions.filter((question) => !question.id || !folded.has(question.id))
}

export function unfoldOtherAnswers(questions: QuestionItem[], shown: QuestionItem[], answers: Record<string, string>): Record<string, string> {
  const fields = new Set(questions.map((question) => question.id))
  const unfolded = { ...answers }
  for (const question of shown) {
    const otherId = otherFieldId(question)
    if (!question.id || !otherId || !fields.has(otherId) || answers[question.id] === undefined) continue
    const { choice, remark } = splitAnswer(answers[question.id], question.options.map((option) => option.label))
    unfolded[question.id] = choice
    if (remark) unfolded[otherId] = remark
  }
  return unfolded
}

function splitAnswer(answer: string, labels: string[]): { choice: string; remark: string } {
  const isChoice = (text: string) => chosenLabels(text, labels) !== null
  if (isChoice(answer)) return { choice: answer, remark: '' }
  const at = answer.indexOf(ANSWER_REMARK_SEPARATOR)
  if (at > 0 && isChoice(answer.slice(0, at))) return { choice: answer.slice(0, at), remark: answer.slice(at + ANSWER_REMARK_SEPARATOR.length) }
  return { choice: '', remark: answer }
}
