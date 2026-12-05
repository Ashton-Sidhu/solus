import type { WorkspaceItem } from './workspace-items'



function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*#{1,6}\s+.*$/gm, ' ')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const BODY_MAX = 260

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

function excerptAround(text: string, at: number, length: number): string {
  const start = Math.max(0, at - 90)
  const head = start === 0 ? '' : '…'
  const tail = text.slice(start)
  const space = start === 0 ? 0 : tail.search(/\s/)
  const from = start + (space > 0 && space < 20 ? space + 1 : 0)
  return head + clip(text.slice(from), Math.max(BODY_MAX, length + 120))
}

function firstSentences(text: string, count: number): string {
  const sentences = text.split(/(?<=[.!?])\s+/)
  return clip(sentences.slice(0, count).join(' '), BODY_MAX)
}

export function peekBody(item: WorkspaceItem, content: string | null, query: string): string {
  const text = content ? plainText(content) : item.snippet
  if (!text) return ''
  const needle = query.trim().toLowerCase()
  if (needle) {
    const at = text.toLowerCase().indexOf(needle)
    if (at !== -1) return excerptAround(text, at, needle.length)
  }
  return firstSentences(text, 2)
}


export type OutlineLine = { n: string; text: string }
export type PeekOutline = { lines: OutlineLine[]; more: number }

const OUTLINE_MAX = 4
const OUTLINE_LINE_MAX = 62

const EMPTY_OUTLINE: PeekOutline = { lines: [], more: 0 }

function inlineText(text: string): string {
  return clip(
    text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .replace(/:+\s*$/, '')
      .trim(),
    OUTLINE_LINE_MAX,
  )
}

function markdownOutline(markdown: string): string[] {
  const body = markdown.replace(/```[\s\S]*?```/g, '')
  const headings = [...body.matchAll(/^(#{1,6})\s+(.+)$/gm)].map((m) => ({
    level: m[1].length,
    text: inlineText(m[2]),
  }))
  if (headings.length) {
    const top = Math.min(...headings.map((h) => h.level))
    const deeper = headings.filter((h) => h.level > top)
    const spine = headings.filter((h) => h.level === top)
    if (spine.length > 1) return spine.map((h) => h.text)
    if (deeper.length) {
      const next = Math.min(...deeper.map((h) => h.level))
      return deeper.filter((h) => h.level === next).map((h) => h.text)
    }
  }
  const ordered = [...body.matchAll(/^\s*\d+[.)]\s+(.+)$/gm)].map((m) => inlineText(m[1]))
  if (ordered.length) return ordered
  return [...body.matchAll(/^\s*[-*+]\s+(.+)$/gm)].map((m) => inlineText(m[1]))
}

export function peekOutline(item: WorkspaceItem, content: string | null): PeekOutline {
  if (!content) return EMPTY_OUTLINE
  const all = markdownOutline(content)
  return {
    lines: all
      .slice(0, OUTLINE_MAX)
      .map((text, i) => ({ n: String(i + 1).padStart(2, '0'), text })),
    more: Math.max(0, all.length - OUTLINE_MAX),
  }
}


export const PEEK_WIDTH = 540
const PEEK_GUTTER = 24
const TITLE_COLUMN = 37
const ROW_OVERLAP = 2

export type PeekBox = { width: number; left: number; top: number }

export function peekBox(
  row: { top: number; bottom: number; left: number },
  ledger: { top: number; bottom: number; left: number; right: number },
  height: number,
): PeekBox {
  const width = Math.min(PEEK_WIDTH, ledger.right - ledger.left - PEEK_GUTTER * 2)
  const left = Math.min(
    Math.max(row.left + TITLE_COLUMN, ledger.left + PEEK_GUTTER),
    ledger.right - PEEK_GUTTER - width,
  )
  const below = row.bottom - ROW_OVERLAP
  const above = row.top + ROW_OVERLAP - height
  const overflows = below + height > ledger.bottom
  const top = overflows && above >= ledger.top ? above : below
  return { width, left, top }
}
