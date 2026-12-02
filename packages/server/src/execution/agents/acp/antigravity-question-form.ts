import { ANSWER_REMARK_SEPARATOR } from '@solus/contracts/question-answer'
import type { QuestionItem } from '@solus/contracts/types'

/**
 * agy's `ask_question` form gives each choice question `<id>` a text field
 * `<id>_other` for an answer that is not one of the choices. The question card
 * has that field already ("Something else…"), so the `_other` field is not a
 * question of its own: the card's remark for `<id>` is its answer.
 */
function otherFieldId(question: QuestionItem): string | null {
  return question.id && question.options.length > 0 ? `${question.id}_other` : null
}

/** The questions to show: each `<id>_other` field folds into its choice question. */
export function foldOtherFields(questions: QuestionItem[]): QuestionItem[] {
  const folded = new Set(questions.map(otherFieldId).filter((id) => id !== null))
  return questions.filter((question) => !question.id || !folded.has(question.id))
}

/**
 * The form's answers with each choice question's remark moved to its `_other`
 * field. The card sends a choice and a remark as one text (`formatAnswer`), so
 * the choice is the part made of the question's own option labels.
 */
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
  const isChoice = (text: string) => text.split(',').map((label) => label.trim()).filter(Boolean).every((label) => labels.includes(label))
  if (isChoice(answer)) return { choice: answer, remark: '' }
  const at = answer.indexOf(ANSWER_REMARK_SEPARATOR)
  if (at > 0 && isChoice(answer.slice(0, at))) return { choice: answer.slice(0, at), remark: answer.slice(at + ANSWER_REMARK_SEPARATOR.length) }
  return { choice: '', remark: answer }
}
