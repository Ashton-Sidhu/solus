import type { Message } from '@solus/contracts/types'
import type { SessionLoadMessage, SessionMessageWindow } from '@solus/contracts/session-history'

export type PreviewMessage = SessionLoadMessage | Message

export interface BoundedPreviewMessage {
  role: 'user' | 'assistant'
  snippet: string
}

export interface PreviewExtraction {
  firstUserMessage: BoundedPreviewMessage | null
  lastAssistantMessage: BoundedPreviewMessage | null
}

export interface LoadedHitWindow {
  window: SessionMessageWindow
  hitMessageId: number
}

export interface HitWindowMessage {
  role: 'user' | 'assistant'
  passage: string
  isHit: boolean
}

export interface HitWindow {
  messages: HitWindowMessage[]
  hiddenBefore: number
  hiddenAfter: number
}

const SNIPPET_LIMIT = 220
const HIT_PASSAGE_LIMIT = 360

export function truncateAtWord(text: string, limit = SNIPPET_LIMIT): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= limit) return clean
  const sliced = clean.slice(0, limit)
  const lastSpace = sliced.lastIndexOf(' ')
  const cut = lastSpace > limit * 0.6 ? sliced.slice(0, lastSpace) : sliced
  return cut.replace(/[,;:\-–—]+$/, '') + '…'
}

function truncateMarkdownAtWord(text: string, limit = SNIPPET_LIMIT): string {
  const clean = text.trim()
  if (clean.length <= limit) return clean
  const sliced = clean.slice(0, limit)
  const lastWhitespace = Math.max(
    sliced.lastIndexOf(' '),
    sliced.lastIndexOf('\n'),
    sliced.lastIndexOf('\t'),
  )
  const cut = lastWhitespace > limit * 0.6 ? sliced.slice(0, lastWhitespace) : sliced
  return cut.replace(/[,;:\-–—]+$/, '') + '…'
}

export function passageAround(text: string, query: string, limit = HIT_PASSAGE_LIMIT): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= limit) return flat
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const haystack = flat.toLowerCase()
  let at = -1
  for (const word of words) {
    const found = haystack.indexOf(word)
    if (found >= 0 && (at < 0 || found < at)) at = found
  }
  if (at < 0) return truncateAtWord(flat, limit)
  let start = Math.max(0, at - Math.floor(limit / 3))
  let end = Math.min(flat.length, start + limit)
  if (start > 0) {
    const space = flat.indexOf(' ', start)
    if (space >= 0 && space < at) start = space + 1
  }
  if (end < flat.length) {
    const space = flat.lastIndexOf(' ', end)
    if (space > at) end = space
  }
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

export interface PreviewParts {
  opening: BoundedPreviewMessage | null
  hit: HitWindowMessage | null
  closing: BoundedPreviewMessage | null
}

export function composePreviewParts(
  preview: PreviewExtraction | null,
  window: HitWindow | null,
): PreviewParts {
  const hitIndex = window ? window.messages.findIndex((message) => message.isHit) : -1
  const hit = window && hitIndex >= 0 ? window.messages[hitIndex] : null
  const hitIsOpening =
    !!hit && !!window && hitIndex === 0 && window.hiddenBefore === 0 && hit.role === 'user'
  const hitIsClosing =
    !!hit
    && !!window
    && hitIndex === window.messages.length - 1
    && window.hiddenAfter === 0
    && hit.role === 'assistant'
  return {
    opening: hitIsOpening
      ? { role: 'user', snippet: hit.passage }
      : (preview?.firstUserMessage ?? null),
    hit: hit && !hitIsOpening && !hitIsClosing ? hit : null,
    closing: hitIsClosing
      ? { role: 'assistant', snippet: hit.passage }
      : (preview?.lastAssistantMessage ?? null),
  }
}

export function boundHitWindow(loaded: LoadedHitWindow, query: string): HitWindow {
  return {
    messages: loaded.window.messages.map((message) =>
      message.messageId === loaded.hitMessageId
        ? { role: message.role, passage: passageAround(message.text, query), isHit: true }
        : { role: message.role, passage: truncateAtWord(message.text), isHit: false },
    ),
    hiddenBefore: loaded.window.hiddenBefore,
    hiddenAfter: loaded.window.hiddenAfter,
  }
}

function isToolCall(m: PreviewMessage): boolean {
  return 'toolName' in m && !!m.toolName
}

function isMeaningful(m: PreviewMessage): boolean {
  if (m.role !== 'user' && m.role !== 'assistant') return false
  if (isToolCall(m)) return false
  if (!(m.content || '').trim()) return false
  return true
}

export function extractPreviewMessages(
  messages: PreviewMessage[] | null | undefined,
): PreviewExtraction {
  if (!messages || messages.length === 0) {
    return { firstUserMessage: null, lastAssistantMessage: null }
  }

  let firstUserMessage: BoundedPreviewMessage | null = null
  for (const m of messages) {
    if (m.role === 'user' && isMeaningful(m)) {
      firstUserMessage = { role: 'user', snippet: truncateAtWord(m.content || '') }
      break
    }
  }

  let lastAssistantMessage: BoundedPreviewMessage | null = null
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'assistant' && isMeaningful(m)) {
      lastAssistantMessage = { role: 'assistant', snippet: truncateMarkdownAtWord(m.content || '') }
      break
    }
  }

  return { firstUserMessage, lastAssistantMessage }
}
