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

export function isVerbatimPreview(preview: string): boolean {
  return !/^ {0,3}(```|~~~)/m.test(preview)
}

export function previewMarkdown(preview: string): string {
  if (!isVerbatimPreview(preview)) return preview
  return `\`\`\`\n${preview.replace(/\n+$/, '')}\n\`\`\``
}
