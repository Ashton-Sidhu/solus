
export interface SearchToken { text: string; start: number; end: number }

interface PreparedText { tokens: readonly SearchToken[]; words: Set<string>; text: string; joined: string }
const tokenCache = new Map<string, PreparedText>()
const WORDS = /\p{Lu}+(?=\p{Lu}\p{Ll}|[^\p{L}]|$)|\p{Lu}?[\p{Ll}\p{M}]+|[\p{L}\p{M}]+|\p{N}+/gu

const ASCII = /^[A-Za-z0-9]*$/
const fold = (text: string) => ASCII.test(text) ? text.toLowerCase() : text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

function tokenize(text: string): SearchToken[] {
  return Array.from(text.matchAll(WORDS), match => ({ text: fold(match[0]), start: match.index, end: match.index + match[0].length }))
}

function prepare(text: string): PreparedText {
  const cached = tokenCache.get(text)
  if (cached) return cached
  const tokens = tokenize(text)
  const words = tokens.map(token => token.text)
  const prepared = { tokens, words: new Set(words), text: words.join(' '), joined: words.join('') }
  if (text.length <= 1024) {
    if (tokenCache.size >= 8192) tokenCache.delete(tokenCache.keys().next().value!)
    tokenCache.set(text, prepared)
  }
  return prepared
}

export function searchTokens(text: string): readonly SearchToken[] { return prepare(text).tokens }

const JOINED_RUN = /[\p{L}\p{M}\p{N}]+/gu

export function joinedRuns(text: string): SearchToken[] {
  const runs: SearchToken[] = []
  for (const match of text.matchAll(JOINED_RUN)) {
    if ((match[0].match(WORDS)?.length ?? 0) < 2) continue
    runs.push({ text: fold(match[0]), start: match.index, end: match.index + match[0].length })
  }
  return runs
}

const RUN_CHARACTER = /[\p{L}\p{M}\p{N}]/u
const REST_OF_RUN = /[\p{L}\p{M}\p{N}]*/uy

function hasNonAsciiRunCharacter(text: string): boolean {
  return RUN_CHARACTER.test(text.replace(/[\0-\x7f]+/g, ''))
}

function runStart(text: string, at: number): number {
  while (at > 0) {
    const previous = at > 1 && text.codePointAt(at - 2)! > 0xffff ? at - 2 : at - 1
    if (!RUN_CHARACTER.test(text.slice(previous, at))) break
    at = previous
  }
  return at
}

function runEnd(text: string, at: number): number {
  REST_OF_RUN.lastIndex = at
  REST_OF_RUN.test(text)
  return REST_OF_RUN.lastIndex
}

export function searchText(text: string): string {
  const words = prepare(text).text
  const runs = joinedRuns(text)
  return runs.length ? `${words} ${runs.map(run => run.text).join(' ')}` : words
}

export function searchTokenMatches(token: string, word: string): boolean {
  return /^\d+$/.test(word) ? token === word : token.startsWith(word)
}

const FILLER_WORDS = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to', 'with'])
const PULL_REQUEST_REFERENCE = /^(?:pr|pulls?|pull\s+request)[\s/#]*(\d+)$/i

function oneEdit(left: string, right: string): boolean {
  if (left.length < 4 || /\d/.test(left) || left[0] !== right[0] || Math.abs(left.length - right.length) > 1) return false
  let a = 0, b = 0, edits = 0
  while (a < left.length && b < right.length) {
    if (left[a] === right[b]) { a++; b++; continue }
    if (++edits > 1) return false
    if (left[a] === right[b + 1] && left[a + 1] === right[b]) { a += 2; b += 2 }
    else if (left.length > right.length) a++
    else if (right.length > left.length) b++
    else { a++; b++ }
  }
  return edits + Number(a < left.length || b < right.length) <= 1
}

function joinsWords(field: PreparedText, word: string): boolean {
  if (!field.joined.includes(word)) return false
  for (let first = 0; first < field.tokens.length; first++) {
    let rest = word
    for (let at = first; at < field.tokens.length && rest; at++) {
      const token = field.tokens[at]!.text
      if (at > first && token.startsWith(rest)) return true
      if (!rest.startsWith(token)) break
      rest = rest.slice(token.length)
      if (!rest && at > first) return true
    }
  }
  return false
}

function holds(field: PreparedText, word: string): 'whole' | 'part' | null {
  if (field.words.has(word)) return 'whole'
  if (/^\d+$/.test(word)) return null
  let at = field.text.indexOf(word)
  while (at > 0 && field.text[at - 1] !== ' ') at = field.text.indexOf(word, at + 1)
  return at >= 0 || joinsWords(field, word) ? 'part' : null
}

function nameQuality(field: PreparedText, words: readonly string[], whole: number): number {
  const phrase = words.join(' ')
  const position = field.text.indexOf(phrase)
  const phraseMatch = position >= 0 && (position === 0 || field.text[position - 1] === ' ')
  const quality = field.text === phrase ? 90 : phraseMatch && position === 0 ? 70 : phraseMatch ? 60 : 50
  return quality + whole / words.length * 8 + Math.min(1, words.length / field.tokens.length) * 2
}

function literalGap(gap: string): string {
  return gap.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&').replaceAll(' ', '\\s+')
}

export interface NameMatch { score: number; typo: boolean }

const WORD_CHARACTER = /[\p{L}\p{N}]/u
const PASSAGE_LEAD = 80
const PASSAGE_LENGTH = 320

export class SearchQuery {
  readonly exactPhrase: boolean
  private readonly phraseGaps: readonly string[]
  private readonly literalPhrase: RegExp | null
  readonly words: readonly string[]
  readonly required: readonly string[]
  readonly pullRequest: SearchQuery | null

  constructor(readonly text: string) {
    const trimmed = text.trim()
    this.exactPhrase = trimmed.length > 2 && /^["“”]/.test(trimmed) && /["“”]$/.test(trimmed)
    const tokens = searchTokens(text)
    this.words = tokens.map(token => token.text)
    this.phraseGaps = this.exactPhrase
      ? tokens.slice(1).map((token, index) => text.slice(tokens[index]!.end, token.start).replace(/\s+/g, ' '))
      : []
    // A pasted text of tens of thousands of characters makes a regular expression too large to compile.
    this.literalPhrase = this.exactPhrase && !this.isEmpty && text.length <= 1024 && this.words.every(word => /^[a-z0-9]+$/.test(word))
      ? new RegExp(this.words.map((word, index) => index ? literalGap(this.phraseGaps[index - 1]!) + word : word).join(''), 'gi')
      : null
    const optional = !this.exactPhrase && this.words.some(word => FILLER_WORDS.has(word)) && this.words.some(word => !FILLER_WORDS.has(word))
    this.required = optional ? this.words.filter(word => !FILLER_WORDS.has(word)) : this.words
    const reference = this.exactPhrase ? trimmed.slice(1, -1).trim() : trimmed
    const number = PULL_REQUEST_REFERENCE.exec(reference)?.[1]
    this.pullRequest = number ? new SearchQuery(number) : null
  }

  get isEmpty(): boolean { return this.words.length === 0 }

  private phraseStart(text: string, tokens: readonly SearchToken[], from = 0): number {
    if (this.isEmpty) return -1
    for (let start = from; start <= tokens.length - this.words.length; start++) {
      if (this.words.every((word, offset) => {
        const token = tokens[start + offset]!
        return token.text === word && (offset === 0 ||
          text.slice(tokens[start + offset - 1]!.end, token.start).replace(/\s+/g, ' ') === this.phraseGaps[offset - 1])
      })) return start
    }
    return -1
  }

  private *phraseSpans(text: string, tokens: readonly SearchToken[]): Generator<SearchToken> {
    for (let at = this.phraseStart(text, tokens); at >= 0; at = this.phraseStart(text, tokens, at + this.words.length)) {
      const start = tokens[at]!.start
      const end = tokens[at + this.words.length - 1]!.end
      yield { text: text.slice(start, end), start, end }
    }
  }

  // A token never crosses a run of letters, marks and numbers, so the runs around a literal hit give the same
  // tokens as the whole text. A non-ASCII character can fold into a phrase that the literal search misses.
  private *literalSpans(literal: RegExp, text: string): Generator<SearchToken> {
    let from = 0, next = 0
    for (;;) {
      literal.lastIndex = next
      const hit = literal.exec(text)
      if (!hit) return
      const offset = Math.max(from, runStart(text, hit.index))
      const runs = text.slice(offset, runEnd(text, literal.lastIndex))
      next = runEnd(text, hit.index)
      for (const span of this.phraseSpans(runs, tokenize(runs))) {
        from = offset + span.end
        next = Math.max(next, from)
        yield { text: span.text, start: offset + span.start, end: from }
      }
    }
  }

  private holdsPhrase(text: string): boolean {
    const literal = this.literalPhrase
    if (literal && !this.literalSpans(literal, text).next().done) return true
    return (!literal || hasNonAsciiRunCharacter(text)) && this.phraseStart(text, searchTokens(text)) >= 0
  }

  matchName(text: string, typos = false): NameMatch | null {
    if (this.isEmpty) return null
    const field = prepare(text)
    if (!field.tokens.length) return null
    if (this.exactPhrase) {
      const start = this.phraseStart(text, field.tokens)
      if (start < 0) return null
      const quality = this.words.length === field.tokens.length ? 90 : start === 0 ? 70 : 60
      return { score: quality + 8 + this.words.length / field.tokens.length * 2, typo: false }
    }
    const words = this.required === this.words ? this.words : this.words.filter(word => field.words.has(word) || this.required.includes(word))
    let whole = 0, typo = false
    for (const word of words) {
      const held = holds(field, word)
      if (held === 'whole') whole++
      if (held) continue
      if (!typos || !field.tokens.some(({ text: token }) => oneEdit(word, token.slice(0, word.length + Number(token.length > word.length))))) return null
      typo = true
    }
    if (typo) return { score: 10 + whole, typo: true }
    return { score: nameQuality(field, words, whole), typo: false }
  }

  hits(text: string): SearchToken[] {
    if (this.exactPhrase) {
      const literal = hasNonAsciiRunCharacter(text) ? null : this.literalPhrase
      return [...literal ? this.literalSpans(literal, text) : this.phraseSpans(text, searchTokens(text))]
    }
    const spans: SearchToken[] = []
    const unmatched = new Set(this.words)
    for (const token of searchTokens(text)) {
      let matched = false
      for (const word of this.words) {
        if (!searchTokenMatches(token.text, word)) continue
        matched = true
        unmatched.delete(word)
      }
      if (matched) spans.push(token)
    }
    if (unmatched.size) for (const run of joinedRuns(text)) {
      if ([...unmatched].some(word => searchTokenMatches(run.text, word))) spans.push(run)
    }
    return spans.sort((a, b) => a.start - b.start || b.end - a.end)
  }

  heldWords(text: string): number {
    if (this.exactPhrase) return this.holdsEveryWord(text) ? this.words.length : 0
    const field = prepare(text)
    return this.required.filter(word => holds(field, word)).length
  }

  holdsEveryWord(text: string): boolean {
    if (this.isEmpty) return false
    if (this.exactPhrase) return this.holdsPhrase(text)
    const field = prepare(text)
    return this.required.every(word => holds(field, word))
  }

  firstHit(text: string): number {
    const field = prepare(text)
    if (this.exactPhrase) return field.tokens[this.phraseStart(text, field.tokens)]?.start ?? -1
    let earliest = -1
    for (const word of this.words) {
      const number = /^\d+$/.test(word)
      let at = field.text.indexOf(word)
      while (at >= 0 && !((at === 0 || field.text[at - 1] === ' ') && (!number || (field.text[at + word.length] ?? ' ') === ' '))) at = field.text.indexOf(word, at + 1)
      if (at >= 0 && (earliest < 0 || at < earliest)) earliest = at
    }
    if (earliest < 0) return joinedRuns(text).find(run => this.words.some(word => searchTokenMatches(run.text, word)))?.start ?? -1
    let index = 0
    for (let at = 0; at < earliest; at++) if (field.text.charCodeAt(at) === 32) index++
    return field.tokens[index]!.start
  }

  passage(text: string, open: string, close: string): string {
    const spans = this.hits(text)
    const first = spans[0]?.start ?? 0
    let start = Math.max(0, first - PASSAGE_LEAD)
    while (start > 0 && start < first && WORD_CHARACTER.test(text[start - 1]!)) start++
    let end = Math.min(text.length, start + PASSAGE_LENGTH)
    while (end < text.length && WORD_CHARACTER.test(text[end]!)) end++
    let passage = start > 0 ? '…' : ''
    let from = start
    for (const { start: at, end: spanEnd } of spans) {
      if (at < from || at >= end) continue
      passage += `${text.slice(from, at)}${open}${text.slice(at, Math.min(spanEnd, end))}${close}`
      from = Math.min(spanEnd, end)
    }
    passage += text.slice(from, end) + (end < text.length ? '…' : '')
    return passage.replace(/\s+/g, ' ').trim()
  }
}
