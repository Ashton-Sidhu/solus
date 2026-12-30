import type { MarkedExtension, Token } from 'marked'
import { SESSION_URL_SOURCE, parseSessionHref } from '@solus/contracts/session-link'


export const ALERT_TOKEN = 'solusAlert'
export const FOOTNOTE_REF_TOKEN = 'solusFootnoteRef'
export const FOOTNOTE_SECTION_TOKEN = 'solusFootnoteSection'
export const FILE_CHIP_GROUP_TOKEN = 'solusFileChipGroup'

export const ALERT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const
export type AlertType = (typeof ALERT_TYPES)[number]

export interface Footnote {
  id: string
  text: string
}

const ALERT_RE = /^ {0,3}>[ \t]*\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)((?: {0,3}>[^\n]*(?:\n|$))*)/i
const FOOTNOTE_REF_RE = /^\[\^([^\]\s]+)\](?!:)/
const FOOTNOTE_SECTION_RE = /^(?:\[\^[^\]\s]+\]:[^\n]*(?:\n(?!\[\^)(?:[ \t]+[^\n]*|[ \t]*(?=\n)))*(?:\n|$))+/
const FOOTNOTE_DEFINITION_RE = /\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?!\[\^)[^\n]*)*)/g

const TAIL_WINDOW_SAFE = Symbol.for('svelte-markdown.tailWindowSafe')

function alertTokenizer(src: string) {
  const match = ALERT_RE.exec(src)
  const alertType = ALERT_TYPES.find((type) => type === match?.[1].toLowerCase())
  if (!match || !alertType) return undefined
  const text = match[2]
    .split('\n')
    .map((line) => line.replace(/^ {0,3}> ?/, ''))
    .join('\n')
    .trim()
  return { type: ALERT_TOKEN, raw: match[0], alertType, text }
}
Object.assign(alertTokenizer, { [TAIL_WINDOW_SAFE]: true })

export const alertMarkedExtension: MarkedExtension = {
  extensions: [
    {
      name: ALERT_TOKEN,
      level: 'block',
      start(src: string) {
        const index = src.search(/(?:^|\n) {0,3}>[ \t]*\[!/)
        return index === -1 ? undefined : index
      },
      tokenizer: alertTokenizer,
    },
  ],
}

export const footnoteMarkedExtension: MarkedExtension = {
  extensions: [
    {
      name: FOOTNOTE_REF_TOKEN,
      level: 'inline',
      start(src: string) {
        const index = src.indexOf('[^')
        return index === -1 ? undefined : index
      },
      tokenizer(src: string) {
        const match = FOOTNOTE_REF_RE.exec(src)
        return match ? { type: FOOTNOTE_REF_TOKEN, raw: match[0], id: match[1] } : undefined
      },
    },
    {
      name: FOOTNOTE_SECTION_TOKEN,
      level: 'block',
      start(src: string) {
        const index = src.search(/(?:^|\n)\[\^[^\]\s]+\]:/)
        return index === -1 ? undefined : index
      },
      tokenizer(src: string) {
        const match = FOOTNOTE_SECTION_RE.exec(src)
        if (!match) return undefined
        const footnotes: Footnote[] = []
        for (const definition of match[0].matchAll(FOOTNOTE_DEFINITION_RE)) {
          footnotes.push({ id: definition[1], text: definition[2].trim() })
        }
        return footnotes.length ? { type: FOOTNOTE_SECTION_TOKEN, raw: match[0], footnotes } : undefined
      },
    },
  ],
}

export const SPACED_IMAGE_PATH_RE = /!\[[^\]\n]*\]\((?:\/|file:)[^\n()]*\s/
const SPACED_IMAGE_RE = /^!\[([^\]\n]*)\]\(((?:\/|file:)[^\n()]*?)(?:\s+"([^"\n]*)")?\)/

function spacedImageTokenizer(this: { lexer: { inlineTokens(src: string): Token[] } }, src: string) {
  const match = SPACED_IMAGE_RE.exec(src)
  const href = match?.[2].trim()
  if (!match || !href || !/\s/.test(href)) return undefined
  return {
    type: 'image',
    raw: match[0],
    href,
    title: match[3] ?? null,
    text: match[1],
    tokens: this.lexer.inlineTokens(match[1]),
  }
}
Object.assign(spacedImageTokenizer, { [TAIL_WINDOW_SAFE]: true })

export const spacedImagePathMarkedExtension: MarkedExtension = {
  extensions: [
    {
      name: 'solusSpacedImagePath',
      level: 'inline',
      start(src: string) {
        const index = src.indexOf('![')
        return index === -1 ? undefined : index
      },
      tokenizer: spacedImageTokenizer,
    },
  ],
}

const FILE_HREF = String.raw`(?:file:\/\/|(?![a-z][a-z0-9+.-]*:|#))[^()\s]+`
export const FILE_CHIP_PUNCTUATION_RE = new RegExp(String.raw`\]\(${FILE_HREF}\)[.,;:!?)]`, 'i')
const FILE_CHIP_GROUP_RE = new RegExp(String.raw`^(\[(?:\\.|[^[\]\\\n])*\]\(${FILE_HREF}\))([.,;:!?)]+)`, 'i')

function fileChipGroupTokenizer(this: { lexer: { inlineTokens(src: string): Token[] } }, src: string) {
  const match = FILE_CHIP_GROUP_RE.exec(src)
  if (!match) return undefined
  const punctuation = { type: 'text', raw: match[2], text: match[2], escaped: false }
  return { type: FILE_CHIP_GROUP_TOKEN, raw: match[0], tokens: [...this.lexer.inlineTokens(match[1]), punctuation] }
}
Object.assign(fileChipGroupTokenizer, { [TAIL_WINDOW_SAFE]: true })

export const fileChipGroupMarkedExtension: MarkedExtension = {
  extensions: [
    {
      name: FILE_CHIP_GROUP_TOKEN,
      level: 'inline',
      start(src: string) {
        const index = src.indexOf('[')
        return index === -1 ? undefined : index
      },
      tokenizer: fileChipGroupTokenizer,
    },
  ],
}

const SESSION_URL_START = 'session://'
const SESSION_URL_RE = new RegExp(`^${SESSION_URL_SOURCE}`)

function sessionUrlTokenizer(this: { lexer: { state: { inLink: boolean } } }, src: string, tokens: Token[]) {
  if (!src.startsWith(SESSION_URL_START) || this.lexer.state.inLink) return undefined
  if (/[\w%/?#=&@+-]$/.test(tokens.at(-1)?.raw ?? '')) return undefined
  const url = SESSION_URL_RE.exec(src)?.[0]
  if (!url || !parseSessionHref(url)) return undefined
  return { type: 'link', raw: url, href: url, title: null, text: url, tokens: [{ type: 'text', raw: url, text: url, escaped: false }] }
}
Object.assign(sessionUrlTokenizer, { [TAIL_WINDOW_SAFE]: true })

export const sessionUrlMarkedExtension: MarkedExtension = {
  extensions: [
    {
      name: 'solusSessionUrl',
      level: 'inline',
      start(src: string) {
        const index = src.indexOf(SESSION_URL_START)
        return index === -1 ? undefined : index
      },
      tokenizer: sessionUrlTokenizer,
    },
  ],
}

const SESSION_URL_EXTENSIONS = [sessionUrlMarkedExtension]
const NO_EXTENSIONS: MarkedExtension[] = []

export function hasSessionUrl(source: string): boolean {
  return source.includes(SESSION_URL_START)
}

/** The extensions for prose that needs no other one. */
export function sessionUrlExtensions(source: string): MarkedExtension[] {
  return hasSessionUrl(source) ? SESSION_URL_EXTENSIONS : NO_EXTENSIONS
}

export function jumpWithinReply(from: HTMLElement, selector: string): void {
  const target = from.closest('.response-markdown')?.querySelector<HTMLElement>(selector)
  if (!target) return
  target.scrollIntoView({ block: 'nearest' })
  target.focus({ preventScroll: true })
}
