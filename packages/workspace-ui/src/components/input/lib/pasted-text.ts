import { formatFileSize } from '../../files/lib/non-text-file'

export interface PastedTextSummary {
  firstLine: string
  lineCount: number
}

export interface PastedTextExcerpt {
  text: string
  isCut: boolean
}

const FIRST_LINE_MAX_CHARS = 80
const EXCERPT_MAX_LINES = 200
const EXCERPT_MAX_CHARS = 20_000

export function summarizePastedText(text: string): PastedTextSummary {
  const body = text.trimEnd()
  let lineCount = 1
  for (let at = body.indexOf('\n'); at !== -1; at = body.indexOf('\n', at + 1)) lineCount += 1
  const start = body.search(/\S/)
  if (start === -1) return { firstLine: '', lineCount }
  const lineEnd = body.indexOf('\n', start)
  const end = Math.min(lineEnd === -1 ? body.length : lineEnd, start + FIRST_LINE_MAX_CHARS)
  return { firstLine: body.slice(start, end).trimEnd(), lineCount }
}

export function pastedTextExtent(summary: PastedTextSummary | undefined, size: number | undefined): string {
  if (summary && summary.lineCount > 1) return `${summary.lineCount.toLocaleString()} lines`
  return size ? formatFileSize(size) : ''
}

export function excerptPastedText(text: string): PastedTextExcerpt {
  let end = 0
  for (let line = 0; line < EXCERPT_MAX_LINES; line += 1) {
    const next = text.indexOf('\n', end)
    if (next === -1) {
      end = text.length
      break
    }
    end = next + 1
  }
  end = Math.min(end, EXCERPT_MAX_CHARS)
  return { text: text.slice(0, end), isCut: end < text.length }
}
