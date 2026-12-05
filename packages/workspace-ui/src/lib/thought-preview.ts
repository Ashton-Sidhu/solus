import { thoughtSummary } from '@solus/client-core/thought-summary'
import { cutText } from '@solus/contracts/text-cut'
import type { Message } from '@solus/contracts/types'

const MAX_PREVIEW_CHARS = 240

export function thoughtPreview(text: string | undefined): string {
  if (!text) return ''
  let start = 0
  while (start < text.length) {
    const end = text.indexOf('\n', start)
    const line = stripMarkdown(text.slice(start, end === -1 ? text.length : end))
    if (line) return line.length > MAX_PREVIEW_CHARS ? `${cutText(line, MAX_PREVIEW_CHARS - 1)}…` : line
    if (end === -1) break
    start = end + 1
  }
  return ''
}

function stripMarkdown(line: string): string {
  if (/^\s*(?:```|~~~|(?:[-*_]\s*){3,}$)/.test(line)) return ''
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)*/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|`)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function firstThoughtPreview(thoughts: string[]): string {
  for (const thought of thoughts) {
    const preview = thoughtPreview(thought)
    if (preview) return preview
  }
  return ''
}

export function latestThoughtPreview(tools: Message[]): string {
  for (let i = tools.length - 1; i >= 0; i--) {
    const thoughts = tools[i].thoughts ?? []
    for (let j = thoughts.length - 1; j >= 0; j--) {
      const preview = thoughtSummary(thoughts[j]!)
      if (preview) return preview
    }
  }
  return ''
}
