import type { Message, QuestionAnswer, QuestionItem, QuestionOption } from '@solus/contracts/types'
import { questionKey } from '@solus/contracts/question-answer'
import { parseQuestionInput } from '@solus/contracts/question-history'

const RECOMMENDED_RE = /[\s·—-]*\(recommended\)\s*$/i

export interface OptionLabelParts {
  text: string
  note: string
}

export function optionLabelParts(label: string): OptionLabelParts {
  const match = RECOMMENDED_RE.exec(label)
  if (!match) return { text: label, note: '' }
  return { text: label.slice(0, match.index).trim(), note: 'recommended' }
}

export interface ResolvedAnswer {
  chosen: QuestionOption[]
  remark: string
  deferred: boolean
}

export function resolveAnswer(question: Pick<QuestionItem, 'options'>, answer: string): ResolvedAnswer {
  const trimmed = answer.trim()
  if (!trimmed) return { chosen: [], remark: '', deferred: true }

  const separator = trimmed.indexOf(' — ')
  const choicePart = separator === -1 ? trimmed : trimmed.slice(0, separator)
  const remarkPart = separator === -1 ? '' : trimmed.slice(separator + 3).trim()

  const picked = new Set<QuestionOption>()
  let rest = choicePart
  for (const option of [...question.options].sort((a, b) => b.label.length - a.label.length)) {
    if (!option.label || !rest.includes(option.label)) continue
    picked.add(option)
    rest = rest.replace(option.label, '')
  }
  if (picked.size > 0 && rest.replace(/,/g, '').trim() === '') {
    return {
      chosen: question.options.filter((option) => picked.has(option)),
      remark: remarkPart,
      deferred: false,
    }
  }

  return { chosen: [], remark: trimmed, deferred: false }
}

export interface AnsweredRecord {
  question: Pick<QuestionItem, 'question'>
  resolved: ResolvedAnswer | null
}

export interface AnsweredSummary {
  label: string
  target: string
}

export function summarizeAnswered(records: AnsweredRecord[]): AnsweredSummary {
  const label =
    records.length === 0
      ? 'Agent question'
      : records.length === 1
        ? records[0]!.question.question
        : `${records.length} questions`

  const target = records
    .map(({ resolved }) => {
      if (!resolved) return ''
      if (resolved.deferred) return 'left to the agent'
      if (resolved.chosen.length) return resolved.chosen.map((option) => optionLabelParts(option.label).text).join(', ')
      return resolved.remark
    })
    .filter(Boolean)
    .join(' · ')

  return { label, target }
}

export function answeredQuestions(answer: QuestionAnswer | undefined, toolInput: string | undefined) {
  const input = answer ?? parseQuestionInput(toolInput)
  const answers = input?.answers
  const questions = (input?.questions ?? []).map((question) => {
    const key = questionKey(question)
    const value = answers && Object.hasOwn(answers, key) ? answers[key] : undefined
    const resolved = value === undefined ? null : resolveAnswer(question, value)
    const chosen = new Set(resolved?.chosen)
    return { key, question, resolved, others: question.options.filter((option) => !chosen.has(option)) }
  })
  return { questions, hasAnswers: !!answers, summary: summarizeAnswered(questions) }
}

export function answeredQuestionText(message: Pick<Message, 'questionAnswer' | 'toolInput' | 'questionResult'>): string {
  const { questions, hasAnswers } = answeredQuestions(message.questionAnswer, message.toolInput)
  const parts: string[] = []
  for (const { question, resolved } of questions) {
    parts.push(question.question)
    for (const option of resolved?.chosen ?? []) parts.push(optionLabelParts(option.label).text, option.description ?? '')
    parts.push(resolved?.remark ?? '')
  }
  if (!hasAnswers) parts.push(message.questionResult ?? '')
  return parts.filter(Boolean).join('\n')
}
