import { Marked, Renderer, type MarkedExtension, type RendererObject, type Token } from 'marked'
import { FOOTNOTE_REF_TOKEN, FOOTNOTE_SECTION_TOKEN } from './markdown-extensions'
import { RAW_HTML_TOKEN } from './raw-html'
import { isBareCodeSpan } from '../../ui/lib/code-span-path'

const WHOLE_REPLY_TOKENS = new Set([RAW_HTML_TOKEN, FOOTNOTE_REF_TOKEN, FOOTNOTE_SECTION_TOKEN])

const PLAIN_TYPES = new Set(['paragraph', 'text', 'strong', 'em', 'del', 'br', 'space', 'hr', 'list', 'list_item', 'blockquote', 'escape'])

export type SettledBlock = { html: string } | { tokens: Token[] }

function childrenOf(token: Token): Token[] {
  if (token.type === 'list') return token.items
  return 'tokens' in token && Array.isArray(token.tokens) ? token.tokens : []
}

function isPlain(token: Token): boolean {
  if (token.type === 'codespan') return isBareCodeSpan(token.text)
  if (!PLAIN_TYPES.has(token.type)) return false
  if (token.type === 'list' && token.loose) return false
  if (token.type === 'list_item' && token.task) return false
  return childrenOf(token).every(isPlain)
}

const markedFor = new WeakMap<MarkedExtension[], Marked>()

const CACHE_MAX_CHARS = 500_000
const ENTRY_MAX_CHARS = CACHE_MAX_CHARS / 4
const settledCache = new Map<string, SettledBlock[] | null>()
let cachedChars = 0
const extensionSetIds = new WeakMap<MarkedExtension[], number>()
let nextExtensionSetId = 0

function cacheKey(source: string, extensions: MarkedExtension[]): string {
  let id = extensionSetIds.get(extensions)
  if (id === undefined) {
    id = nextExtensionSetId++
    extensionSetIds.set(extensions, id)
  }
  return `${id}:${source}`
}

const messageRenderer: RendererObject = {
  list(token) {
    return Renderer.prototype.list.call(this, token).replace(/^<(?:ul|ol)/, '$& dir="auto"')
  },
  blockquote(token) {
    return Renderer.prototype.blockquote.call(this, token).replace(/^<blockquote/, '$& dir="auto"')
  },
}

export function splitSettledThought(text: string) {
  let fence = false
  let boundary = 0
  let start = 0
  for (;;) {
    const end = text.indexOf('\n', start)
    if (end < 0) break
    const line = text.slice(start, end)
    if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) fence = !fence
    else if (!fence && /^[ \t\r]*$/.test(line) && start > 0) boundary = end + 1
    start = end + 1
  }
  return { settled: text.slice(0, boundary), tail: text.slice(boundary) }
}

export function settledMarkdownBlocks(source: string, extensions: MarkedExtension[]): SettledBlock[] | null {
  if (source.length > ENTRY_MAX_CHARS) return lexSettledBlocks(source, extensions)
  const key = cacheKey(source, extensions)
  const hit = settledCache.get(key)
  if (hit !== undefined) {
    settledCache.delete(key)
    settledCache.set(key, hit)
    return hit
  }
  const blocks = lexSettledBlocks(source, extensions)
  settledCache.set(key, blocks)
  cachedChars += source.length
  for (const [oldest] of settledCache) {
    if (cachedChars <= CACHE_MAX_CHARS) break
    settledCache.delete(oldest)
    cachedChars -= oldest.length - oldest.indexOf(':') - 1
  }
  return blocks
}

function lexSettledBlocks(source: string, extensions: MarkedExtension[]): SettledBlock[] | null {
  if (extensions.some((extension) => extension.extensions?.some((tokenizer) => WHOLE_REPLY_TOKENS.has(tokenizer.name)))) return null
  let marked = markedFor.get(extensions)
  if (!marked) {
    marked = new Marked({ gfm: true, breaks: false, pedantic: false, renderer: messageRenderer }, ...extensions)
    markedFor.set(extensions, marked)
  }
  const blocks: SettledBlock[] = []
  let plain: Token[] = []
  const flushPlain = () => {
    if (!plain.length) return
    blocks.push({ html: marked.parser(plain) })
    plain = []
  }
  for (const token of marked.lexer(source)) {
    const last = blocks.at(-1)
    if (token.type === 'space' && !plain.length && last && 'tokens' in last) {
      last.tokens.push(token)
      continue
    }
    if (isPlain(token)) {
      plain.push(token)
      continue
    }
    flushPlain()
    const previous = blocks.at(-1)
    if (previous && 'tokens' in previous) previous.tokens.push(token)
    else blocks.push({ tokens: [token] })
  }
  flushPlain()
  return blocks
}
