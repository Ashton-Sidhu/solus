import type { QuestionItem, QuestionRequest } from './types'


export function questionKey(q: Pick<QuestionItem, 'id' | 'question'>): string {
  return q.id || q.question
}

export function questionTakesAttachments(request: Pick<QuestionRequest, 'kind'>): boolean {
  return !request.kind || request.kind === 'standard'
}

export const ANSWER_REMARK_SEPARATOR = ' — '

export function formatAnswer(choice: string, comment?: string, attachmentPaths: readonly string[] = []): string {
  const remark = (comment ?? '').trim()
  const text = choice && remark ? `${choice}${ANSWER_REMARK_SEPARATOR}${remark}` : choice || remark
  if (attachmentPaths.length === 0) return text
  return [text, ...attachmentPaths.map((path) => `[Attached file: ${path}]`)].filter(Boolean).join('\n')
}

export function chosenLabels(choice: string, labels: readonly string[]): string[] | null {
  const longestFirst = [...labels].sort((a, b) => b.length - a.length)
  const chosen: string[] = []
  let rest = choice.trim()
  while (rest) {
    const label = longestFirst.find((candidate) => rest === candidate || rest.startsWith(`${candidate},`))
    if (!label) return null
    chosen.push(label)
    rest = rest.slice(label.length).replace(/^,\s*/, '')
  }
  return chosen
}

export function draftWithUnsentRemarks(draft: string, remarks: readonly string[]): string {
  const typed = remarks.map((remark) => remark.trim()).filter(Boolean)
  if (typed.length === 0) return draft
  const text = typed.join('\n\n')
  return draft.trim() ? `${draft.trimEnd()}\n\n${text}` : text
}

export interface QuestionParts {
  ask: string
  context: string
}

const LONGEST_ASK = 160

export function questionParts(text: string): QuestionParts {
  const whole = { ask: text, context: '' }
  const trimmed = text.trim()
  if (!trimmed.endsWith('?')) return whole
  const boundaries = [...trimmed.matchAll(/[.!:]\s+(?=\S)|\n\s*\n(?=\S)/g)]
  const last = boundaries.at(-1)
  if (!last || last.index === undefined) return whole
  const cut = last.index + last[0].length
  const context = trimmed.slice(0, cut).trimEnd()
  const ask = trimmed.slice(cut)
  if (ask.length > LONGEST_ASK || /\n/.test(ask)) return whole
  if ((ask.match(/`/g)?.length ?? 0) % 2 !== 0) return whole
  if ((context.match(/```/g)?.length ?? 0) % 2 !== 0) return whole
  return { ask, context }
}

export function isVerbatimPreview(preview: string): boolean {
  return !/^ {0,3}(```|~~~)/m.test(preview)
}

export function previewMarkdown(preview: string): string {
  if (!isVerbatimPreview(preview)) return preview
  return `\`\`\`\n${preview.replace(/\n+$/, '')}\n\`\`\``
}
