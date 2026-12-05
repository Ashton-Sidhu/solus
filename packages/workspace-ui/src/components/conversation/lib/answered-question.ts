import type { QuestionItem, QuestionOption } from '@solus/contracts/types'
import { optionLabelParts } from './interrupt'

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
        ? records[0].question.question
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
