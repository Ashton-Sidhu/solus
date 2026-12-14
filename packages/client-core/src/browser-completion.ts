const COMPLETION_MARKER = /^ {0,3}::browser-complete\{title="((?:[^"\\\r\n]|\\["\\])+)"\}[ \t]*\r?$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

export const BROWSER_COMPLETION_STATUS = 'Browser activity complete'

export type ReplyPart =
  | { kind: 'assistant'; start?: number; end?: number }
  | { kind: 'browser-completion'; start: number; title: string }

export function browserCompletionParts(text: string): ReplyPart[] | null {
  if (!text.includes('::browser-complete{')) return null
  const last = text.lastIndexOf('::browser-complete{')
  const parts: ReplyPart[] = []
  let start = 0
  let fence: string | undefined
  for (let at = 0; at <= last;) {
    const newline = text.indexOf('\n', at)
    const end = newline < 0 ? text.length : newline
    const line = text.slice(at, end)
    const delimiter = FENCE.exec(line)?.[1]
    if (delimiter) {
      if (!fence) fence = delimiter
      else if (delimiter.startsWith(fence) && line.trim() === delimiter) fence = undefined
    } else if (!fence) {
      const title = COMPLETION_MARKER.exec(line)?.[1]?.replace(/\\(["\\])/g, '$1').trim()
      if (title) {
        const before = text.slice(start, at).trimEnd()
        if (before) parts.push({ kind: 'assistant', start, end: start + before.length })
        parts.push({ kind: 'browser-completion', start: at, title })
        start = end + 1
        while (text[start] === '\n' || text[start] === '\r') start++
      }
    }
    at = end + 1
  }
  if (!parts.length) return null
  if (text.slice(start).trim()) parts.push({ kind: 'assistant', start })
  return parts
}
