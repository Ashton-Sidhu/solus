import { Lexer, type MarkedExtension, type Token } from 'marked'
import { needsSandbox } from '../../artifact/lib/artifact-view'


const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title'])

const TAG_NAME_RE = /^<\/?([a-zA-Z][a-zA-Z0-9-]*)/

function tagEnd(src: string, from: number): number {
  let quote = ''
  for (let i = from + 1; i < src.length; i++) {
    const ch = src[i]
    if (quote) {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '>') return i + 1
  }
  return -1
}

function isSelfClosing(src: string, from: number, to: number): boolean {
  return src.slice(from, to).trimEnd().endsWith('/>')
}

function rawTextEnd(src: string, tag: string, open: number): number {
  const closing = new RegExp(`</${tag}(?=[\\t\\n\\f\\r />])`, 'ig')
  closing.lastIndex = open
  const match = closing.exec(src)
  return match ? tagEnd(src, match.index) : -1
}

function balancedEnd(src: string, tag: string, open: number): number {
  let depth = 1
  let i = open
  while (depth > 0) {
    const next = src.indexOf('<', i)
    if (next === -1) return -1
    if (src.startsWith('<!--', next)) {
      const close = src.indexOf('-->', next)
      if (close === -1) return -1
      i = close + 3
      continue
    }
    const end = tagEnd(src, next)
    if (end === -1) return -1
    const found = TAG_NAME_RE.exec(src.slice(next, next + 64))?.[1]?.toLowerCase()
    const closing = src[next + 1] === '/'
    if (found === tag) depth += closing ? -1 : isSelfClosing(src, next, end) ? 0 : 1
    else if (found && !closing && RAW_TEXT_TAGS.has(found)) {
      i = rawTextEnd(src, found, end)
      if (i === -1) return -1
      continue
    }
    i = end
  }
  return i
}

function elementEnd(src: string, from: number): number {
  if (src[from] !== '<') return -1
  if (src.startsWith('<!--', from)) {
    const close = src.indexOf('-->', from)
    return close === -1 ? -1 : close + 3
  }
  if (src[from + 1] === '!') return tagEnd(src, from)

  const name = TAG_NAME_RE.exec(src.slice(from, from + 64))?.[1]
  if (!name || src[from + 1] === '/') return -1
  const open = tagEnd(src, from)
  if (open === -1) return -1

  const tag = name.toLowerCase()
  if (VOID_TAGS.has(tag) || isSelfClosing(src, from, open)) return open
  if (RAW_TEXT_TAGS.has(tag)) return rawTextEnd(src, tag, open)
  return balancedEnd(src, tag, open)
}

export interface RawHtmlRun {
  raw: string
  html: string
}

export function rawHtmlRun(src: string): RawHtmlRun | null {
  const indent = /^[ \t]{0,3}(?=<)/.exec(src)
  if (!indent) return null

  let cursor = indent[0].length
  let end = -1
  for (;;) {
    const next = elementEnd(src, cursor)
    if (next === -1) break
    end = next
    const gap = /^\s*/.exec(src.slice(next))![0]
    if (src[next + gap.length] !== '<') break
    cursor = next + gap.length
  }
  if (end === -1) return null

  const html = src.slice(0, end)
  if (!needsSandbox(html)) return null
  const trailing = /^[ \t]*\n?/.exec(src.slice(end))![0]
  return { raw: src.slice(0, end + trailing.length), html: html.trim() }
}

export const RAW_HTML_TOKEN = 'solusRawHtml'

export const rawHtmlMarkedExtension: MarkedExtension = {
  extensions: [
    {
      name: RAW_HTML_TOKEN,
      level: 'block',
      start(src: string) {
        const index = src.search(/(?:^|\n)[ \t]{0,3}</)
        return index === -1 ? undefined : index
      },
      tokenizer(src: string) {
        const run = rawHtmlRun(src)
        if (!run) return undefined
        return { type: RAW_HTML_TOKEN, raw: run.raw, html: run.html }
      },
    },
  ],
}

const BARE_TAG_RE = /^<(\/?)([a-zA-Z][\w-]*)\s*>/

function hasOpenElement(tokens: Token[], name: string): boolean {
  let depth = 0
  for (const token of tokens) {
    if (token.type !== 'html' || token.raw.trimEnd().endsWith('/>')) continue
    const tag = /^<(\/?)([a-zA-Z][\w-]*)/.exec(token.raw.trimStart())
    if (tag?.[2].toLowerCase() === name) depth += tag[1] ? -1 : 1
  }
  return depth > 0
}

function hasClosingTag(src: string, name: string): boolean {
  let depth = 1
  for (const tag of src.matchAll(new RegExp(`<(/?)${name}(?=[\\s/>])[^>]*>`, 'gi'))) {
    if (tag[0].endsWith('/>')) continue
    depth += tag[1] ? -1 : 1
    if (depth === 0) return true
  }
  return false
}

function unpairedBareTag(src: string, tokens: Token[]): string | null {
  const tag = BARE_TAG_RE.exec(src)
  if (!tag) return null
  const name = tag[2].toLowerCase()
  if (VOID_TAGS.has(name) || RAW_TEXT_TAGS.has(name)) return null
  const paired = tag[1]
    ? hasOpenElement(tokens, name)
    : hasClosingTag(src.slice(tag[0].length), name)
  return paired ? null : tag[0]
}

export const bareTagMarkedExtension: MarkedExtension = {
  extensions: [
    {
      name: 'solusBareTagBlock',
      level: 'block',
      tokenizer(src: string, tokens: Token[]) {
        const indent = /^ {0,3}/.exec(src)![0].length
        if (!unpairedBareTag(src.slice(indent), tokens)) return undefined
        const block = Lexer.rules.block.gfm.html.exec(src)
        if (!block) return undefined
        const text = block[0].trim()
        return { type: 'paragraph', raw: block[0], text, tokens: this.lexer.inline(text) }
      },
    },
    {
      name: 'solusBareTag',
      level: 'inline',
      start(src: string) {
        const index = src.indexOf('<')
        return index === -1 ? undefined : index
      },
      tokenizer(src: string, tokens: Token[]) {
        const tag = unpairedBareTag(src, tokens)
        return tag ? { type: 'text', raw: tag, text: tag } : undefined
      },
    },
  ],
}
