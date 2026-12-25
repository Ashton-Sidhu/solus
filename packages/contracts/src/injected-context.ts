import type { ForwardedMessage } from './user'

export function forwardingHeader(source: ForwardedMessage): string {
  const scope = source.assignment
    ? 'Your assignment from the parent session (do only this part):\n' + source.assignment
    : 'The parent session assigned you the following request.'
  return scope + '\n\nOriginal user message (forwarded verbatim):\n\n'
}

export const REVIEW_GUIDE_CONTEXT = '\n\n[Session review guide instructions]\n'

const INJECTED_CONTEXT_REGEX = /\[Referenced Plan:|\[Referenced Work:|\[Referenced Host:|\[Referenced Notebook:|\[Referenced Office Document:/
const DRAFT_REFERENCE_BLOCK = /(?:^|\r?\n\r?\n)\[Referenced Draft\] \{[^\r\n]*\}(?=\r?\n\r?\n|$)/g
const SESSION_REFERENCE_BLOCK = /(?:^|\r?\n\r?\n)\[Referenced Session: "(?:(?!\r?\n\r?\n\[Referenced Session: )[\s\S])*?" \(session_id: ([^,\r\n]+), provider: [\w-]+\)\]\r?\nCall (?:read_session|solus_session_read) with session_id "\1" to read its transcript before responding\.(?=\r?\n\r?\n|$)/g
const ATTACHMENT_CONTEXT_BLOCK = /\r?\n\r?\n\[Referenced (?:Notebook|Office Document): [^\r\n]*\][\s\S]*$/

const LEADING_ATTACHED_FILES = /^(?:\[Attached file: [^\n]+\]\n)+\n/

export function stripAttachedFileLines(text: string): string {
  return text.replace(LEADING_ATTACHED_FILES, '')
}

export function splitPromptFiles(content: string) {
  const paths: string[] = []
  if (!content.startsWith('[Attached file: ')) return { text: content, paths }
  const lines = content.split('\n')
  for (const line of lines) {
    const path = /^\[Attached file: (.+)\]$/.exec(line)?.[1]
    if (!path) break
    paths.push(path)
  }
  if (!paths.length || (paths.length < lines.length && lines[paths.length] !== '')) return { text: content, paths: [] }
  return { text: lines.slice(paths.length).join('\n').replace(/^\n+/, ''), paths }
}

export function stripAttachmentContext(text: string): string {
  return text.replace(ATTACHMENT_CONTEXT_BLOCK, '')
}

export function stripSessionReferenceContext(text: string): string {
  return text.replace(DRAFT_REFERENCE_BLOCK, '').replace(SESSION_REFERENCE_BLOCK, '')
}

export function stripInjectedContext(text: string): string {
  const boundary = /^\s*\/review-guide(?:\s|$)/.test(text) ? text.lastIndexOf(REVIEW_GUIDE_CONTEXT) : -1
  const typed = stripSessionReferenceContext(boundary < 0 ? text : text.slice(0, boundary))
  const injectedContextIndex = typed.search(INJECTED_CONTEXT_REGEX)
  return injectedContextIndex === -1
    ? typed
    : typed.slice(0, injectedContextIndex).trimEnd()
}
