import { GITHUB_EMOJI_ALIASES } from './github-emoji-aliases'
import { githubMediaUrl } from './github-links'

function markdownRunEndFinder(markdown: string, delimiter: RegExp) {
  let runStart = -1
  let runEnd = -1
  return (start: number) => {
    if (start >= runStart && start <= runEnd) return runEnd
    delimiter.lastIndex = start
    runStart = start
    let match = delimiter.exec(markdown)
    while (match?.[0].length === 2 && match[0][0] === '\\') match = delimiter.exec(markdown)
    runEnd = match?.index ?? markdown.length
    return runEnd
  }
}

function markdownLinkTailScanner(markdown: string) {
  const whitespaceEnd = markdownRunEndFinder(markdown, /\S|\n[ \t\r]*\n/g)
  const doubleQuoteEnd = markdownRunEndFinder(markdown, /\\[\\"]|"|\n[ \t\r]*\n/g)
  const singleQuoteEnd = markdownRunEndFinder(markdown, /\\[\\']|'|\n[ \t\r]*\n/g)
  const parenthesisEnd = markdownRunEndFinder(markdown, /\\[\\()]|[()]|\n[ \t\r]*\n/g)
  const titleWhitespaceEnd = markdownRunEndFinder(markdown, /\S|\n[ \t\r]*\n/g)
  return (start: number) => {
    const end = whitespaceEnd(start)
    const quote = markdown[end]
    if (quote === ')') return end + 1
    if (end === start || (quote !== '"' && quote !== "'" && quote !== '(')) return null
    const titleEnd = quote === '"' ? doubleQuoteEnd : quote === "'" ? singleQuoteEnd : parenthesisEnd
    const quoteEnd = titleEnd(end + 1)
    if (markdown[quoteEnd] !== (quote === '(' ? ')' : quote)) return null
    const close = titleWhitespaceEnd(quoteEnd + 1)
    return markdown[close] === ')' ? close + 1 : null
  }
}

const MAX_BARE_DESTINATION_PAREN_DEPTH = 32

function bareMarkdownLinkDestinationEnd(markdown: string, start: number): number | null {
  const delimiter = /[\s()\\]/g
  delimiter.lastIndex = start
  let depth = 0
  while (true) {
    const index = delimiter.exec(markdown)?.index ?? markdown.length
    const char = markdown[index]
    if (char === '\\') {
      if (/[()\\]/.test(markdown[index + 1] ?? '')) delimiter.lastIndex = index + 2
    } else if (char === '(') {
      if (depth === MAX_BARE_DESTINATION_PAREN_DEPTH) return null
      depth += 1
    } else if (char === ')' && depth > 0) {
      depth -= 1
    } else {
      return depth === 0 ? index : null
    }
  }
}

function markdownLinkDestinationScanner(markdown: string) {
  const whitespaceEnd = markdownRunEndFinder(markdown, /\S/g)
  const angleEnd = markdownRunEndFinder(markdown, /[>\n]/g)
  const angleTail = markdownLinkTailScanner(markdown)
  const bareTail = markdownLinkTailScanner(markdown)
  return (start: number) => {
    if (markdown[start] !== '(') return null
    const hrefStart = whitespaceEnd(start + 1)
    if (markdown[hrefStart] === '<') {
      const hrefEnd = angleEnd(hrefStart + 1)
      if (hrefEnd > hrefStart + 1 && markdown[hrefEnd] === '>') {
        const end = angleTail(hrefEnd + 1)
        if (end !== null) return { hrefStart: hrefStart + 1, hrefEnd, end }
      }
    }
    const hrefEnd = bareMarkdownLinkDestinationEnd(markdown, hrefStart)
    if (hrefEnd === null) return null
    const end = bareTail(hrefEnd)
    return end === null ? null : { hrefStart, hrefEnd, end }
  }
}

export type PullRequestBodySegment =
  | {
      readonly id: string
      readonly kind: 'markdown'
      readonly text: string
      readonly sourceOffset: number
    }
  | {
      readonly id: string
      readonly kind: 'attachment'
      readonly url: string
      readonly media: 'video' | 'image' | 'unknown'
      readonly label?: string
    }
  | {
      readonly id: string
      readonly kind: 'table'
      readonly rows: ReadonlyArray<ReadonlyArray<PullRequestBodyTableCell>>
    }

type PullRequestBodyTableCell = {
  readonly header: boolean
  readonly segments: ReadonlyArray<PullRequestBodySegment>
}

const FENCE_PATTERN = /^\s{0,3}(?:(?:[-+*]|\d{1,9}[.)]) {1,4})?(`{3,}(?!`)|~{3,}(?!~))(.*)\r?$/u
const LIST_ITEM_PATTERN = /^\s{0,3}(?:[-+*]|\d{1,9}[.)]) /u

function indentColumns(line: string): number {
  let column = 0
  for (const char of /^[ \t]*/u.exec(line)![0]) column += char === '\t' ? 4 - (column % 4) : 1
  return column
}

const VIDEO_TAG_MAX_LINES = 8

const INDENTED_CODE_PATTERN = /^(?: {4}| {0,3}\t)/u
const HTML_COMMENT_START_PATTERN = /^ {0,3}<!--/u
const BARE_URL_PATTERN = /^<?(https?:\/\/\S+?)>?$/u
const IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|gif|webp|avif|heic|heif|svg)$/iu

const MARKDOWN_DESTINATION_TOKEN_PATTERN = /\\([!-/:-@[-`{-~])|&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[A-Za-z][A-Za-z\d]{1,31});/gu
const VIDEO_EXTENSION_PATTERN = /\.(?:mp4|webm|mov|m4v|m2ts?|ogv)$/iu

const VIDEO_SOURCE_TAG_PATTERN = /<(?:video|source)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/giu
const HTML_ATTRIBUTE_PATTERN = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/gu
const HTML_AMPERSAND_REFERENCE_PATTERN = /&(?:amp|AMP|#0*38|#[xX]0*26);/gu

function videoTagSource(html: string): string | undefined {
  for (const tag of html.matchAll(VIDEO_SOURCE_TAG_PATTERN)) {
    for (const attribute of tag[1]!.matchAll(HTML_ATTRIBUTE_PATTERN)) {
      if (attribute[1]!.toLowerCase() !== 'src') continue
      const value = attribute[2] ?? attribute[3] ?? attribute[4]
      if (value) return value.replace(HTML_AMPERSAND_REFERENCE_PATTERN, '&')
    }
  }
  return undefined
}

const STANDALONE_VIDEO_TAG_PATTERN = /^\s*<video\b/iu
const VIDEO_TAG_END_PATTERN = /<\/video>\s*$/iu
const VIDEO_TAG_CLOSE_PATTERN = /<\/video>/iu

const TABLE_MAX_LINES = 64
const TABLE_START_PATTERN = /^\s*<table\b/iu
const TABLE_END_PATTERN = /<\/table>\s*$/iu
const TABLE_OPEN_PATTERN = /<table\b/giu
const TABLE_CLOSE_PATTERN = /<\/table\s*>/giu
const TABLE_STRUCTURE_TAG_PATTERN = /<(\/?)(table|thead|tbody|tfoot|tr|td|th)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/giu
const CELL_SPAN_PATTERN = /\b(?:col|row)span\b/iu

function webUrl(url: string): URL | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null
  } catch {
    return null
  }
}

function standaloneMarkdownLink(trimmed: string): { label: string; url: string } | null {
  if (!trimmed.startsWith('[')) return null
  const closeBracket = trimmed.indexOf(']')
  if (closeBracket < 0 || trimmed[closeBracket + 1] !== '(') return null
  const destination = markdownLinkDestinationScanner(trimmed)(closeBracket + 1)
  if (destination === null || destination.end !== trimmed.length) return null
  let hasCharacterReference = false
  const url = trimmed.slice(destination.hrefStart, destination.hrefEnd).replace(MARKDOWN_DESTINATION_TOKEN_PATTERN, (token, escaped: string | undefined) => {
    if (escaped !== undefined) return escaped
    hasCharacterReference = true
    return token
  })
  return url && !hasCharacterReference ? { label: trimmed.slice(1, closeBracket), url } : null
}

function attachmentFromLine(line: string): Omit<Extract<PullRequestBodySegment, { kind: 'attachment' }>, 'id' | 'kind'> | null {
  const trimmed = line.trim()
  const link = standaloneMarkdownLink(trimmed)
  const url = link?.url ?? BARE_URL_PATTERN.exec(trimmed)?.[1]
  if (url === undefined) return null
  const path = webUrl(url)?.pathname
  if (path === undefined) return null
  const media = VIDEO_EXTENSION_PATTERN.test(path) ? 'video' : IMAGE_EXTENSION_PATTERN.test(path) ? 'image' : githubMediaUrl(url)?.kind
  if (media === undefined) return null
  const label = link?.label.trim()
  return label ? { url, media, label } : { url, media }
}

type TableRows = ReadonlyArray<ReadonlyArray<PullRequestBodyTableCell>>

function tableRows(html: string, htmlOffset: number): TableRows | null {
  const rows: PullRequestBodyTableCell[][] = []
  let row: PullRequestBodyTableCell[] | null = null
  let cell: { tag: string; contentStart: number } | null = null
  let opened = false
  let closed = false
  let cursor = 0
  for (const match of html.matchAll(TABLE_STRUCTURE_TAG_PATTERN)) {
    const closing = match[1] === '/'
    const tag = match[2]!.toLowerCase()
    if (cell !== null) {
      if (!closing || tag !== cell.tag) return null
      const content = html.slice(cell.contentStart, match.index)
      if (content.split('\n').some((line) => INDENTED_CODE_PATTERN.test(line) && line.trim())) return null
      row!.push({
        header: tag === 'th',
        segments: splitBodyAt(content, htmlOffset + cell.contentStart),
      })
      cell = null
    } else {
      if (html.slice(cursor, match.index).trim().length > 0) return null
      const tableOpen = opened && !closed
      if (tag === 'table') {
        if (closing ? !tableOpen || row !== null : opened) return null
        opened = true
        closed = closing
      } else if (tag === 'tr') {
        if (!tableOpen || closing === (row === null)) return null
        if (closing) rows.push(row!)
        row = closing ? null : []
      } else if (tag === 'td' || tag === 'th') {
        if (closing || row === null || CELL_SPAN_PATTERN.test(match[3]!)) return null
        cell = { tag, contentStart: match.index + match[0].length }
      } else if (!tableOpen || row !== null) {
        return null
      }
    }
    cursor = match.index + match[0].length
  }
  if (!closed || html.slice(cursor).trim().length > 0) return null
  return rows.filter((cells) => cells.length > 0)
}

function mediaTableAt(lines: ReadonlyArray<string>, start: number, startOffset: number): { end: number; rows: TableRows | null } {
  const lastCandidate = Math.min(start + TABLE_MAX_LINES, lines.length) - 1
  let depth = 0
  let end = start
  for (; ; end += 1) {
    const line = lines[end]!
    depth += (line.match(TABLE_OPEN_PATTERN)?.length ?? 0) - (line.match(TABLE_CLOSE_PATTERN)?.length ?? 0)
    if (depth <= 0 || end === lastCandidate) break
  }
  if (depth !== 0 || !TABLE_END_PATTERN.test(lines[end]!)) return { end, rows: null }
  const rows = tableRows(lines.slice(start, end + 1).join('\n'), startOffset)
  const hasMedia = rows?.some((cells) => cells.some((cell) => cell.segments.some((segment) => segment.kind === 'attachment')))
  return { end, rows: hasMedia ? rows : null }
}

function withDefinitions(segment: PullRequestBodySegment, definitions: string): PullRequestBodySegment {
  if (segment.kind === 'attachment') return segment
  if (segment.kind === 'table') {
    return {
      ...segment,
      rows: segment.rows.map((cells) =>
        cells.map((cell) => ({
          ...cell,
          segments: cell.segments.map((inner) => withDefinitions(inner, definitions)),
        })),
      ),
    }
  }
  if (!segment.text.includes('[')) return segment
  const bomLength = segment.sourceOffset === 0 && segment.text.startsWith('\uFEFF') ? 1 : 0
  return {
    ...segment,
    text: definitions + segment.text.slice(bomLength),
    sourceOffset: segment.sourceOffset + bomLength - definitions.length,
  }
}

export type FindReferenceDefinitions = (body: string) => ReadonlyArray<string>

const DEFINITIONS_MAX_ADDED_LENGTH = 256 * 1024

function segmentsWithReferences(segments: ReadonlyArray<PullRequestBodySegment>): number {
  let count = 0
  for (const segment of segments) {
    if (segment.kind === 'markdown') count += segment.text.includes('[') ? 1 : 0
    else if (segment.kind === 'table') {
      for (const cells of segment.rows) for (const cell of cells) count += segmentsWithReferences(cell.segments)
    }
  }
  return count
}

export function splitPullRequestBody(body: string, findDefinitions: FindReferenceDefinitions): ReadonlyArray<PullRequestBodySegment> {
  const segments = splitBodyAt(body, 0)
  const whole = segments.length === 1 && segments[0]!.kind === 'markdown'
  if (whole || !body.includes(']:')) return segments
  const definitions = findDefinitions(body)
  if (definitions.length === 0) return segments
  const leading = `${definitions.join('\n')}\n\n`
  if (leading.length * segmentsWithReferences(segments) > DEFINITIONS_MAX_ADDED_LENGTH) {
    const text = body.replace(/^(?:\r|\n)+/u, '')
    return [
      {
        id: 'markdown:0',
        kind: 'markdown',
        text: text.trimEnd(),
        sourceOffset: body.length - text.length,
      },
    ]
  }
  return segments.map((segment) => withDefinitions(segment, leading))
}

function splitBodyAt(body: string, baseOffset: number): ReadonlyArray<PullRequestBodySegment> {
  const segments: PullRequestBodySegment[] = []
  const markdown: string[] = []
  let markdownStart = 0
  let openFence: {
    readonly marker: string
    readonly flushLeft: boolean
    readonly itemIndent: number
  } | null = null
  let openComment = false

  const flushMarkdown = () => {
    const joined = markdown.join('\n')
    const text = joined.replace(/^(?:\r?\n)+/u, '')
    const sourceOffset = markdownStart + joined.length - text.length
    markdown.length = 0
    if (text.trim().length > 0) {
      segments.push({
        id: `markdown:${segments.length}`,
        kind: 'markdown',
        text: text.trimEnd(),
        sourceOffset,
      })
    }
  }

  const lines = body.replace(/\r(?!\n)/gu, '\n').split('\n')
  let tableScannedThrough = -1
  let lineStart = baseOffset
  for (let index = 0; index < lines.length; lineStart += lines[index]!.length + 1, index += 1) {
    const line = lines[index]!
    if (markdown.length === 0) markdownStart = lineStart
    if (openComment) {
      if (line.includes('-->')) {
        openComment = false
      }
      markdown.push(line)
      continue
    }
    if (openFence !== null && openFence.itemIndent > 0 && line.trim() && indentColumns(line) < openFence.itemIndent) {
      openFence = null
    }
    const fenceMatch = FENCE_PATTERN.exec(line)
    const isInlineCode =
      openFence === null && fenceMatch?.[1]![0] === '`' && (fenceMatch[2]!.match(/`+/gu) ?? []).some((run) => run.length === fenceMatch[1]!.length)
    const isListText = openFence === null && fenceMatch?.[1]![0] === '`' && fenceMatch[2]!.includes('`') && LIST_ITEM_PATTERN.test(line)
    if (fenceMatch !== null && !isInlineCode && !isListText) {
      const fence = fenceMatch[1]!
      const closes =
        openFence !== null &&
        fence[0] === openFence.marker[0] &&
        fence.length >= openFence.marker.length &&
        fenceMatch[2]!.trim().length === 0 &&
        !LIST_ITEM_PATTERN.test(line) &&
        !(openFence.flushLeft && INDENTED_CODE_PATTERN.test(line)) &&
        !(openFence.itemIndent > 0 && indentColumns(line) > openFence.itemIndent + 3)
      if (openFence === null) {
        openFence = {
          marker: fence,
          flushLeft: line.startsWith(fence),
          itemIndent: LIST_ITEM_PATTERN.test(line) ? line.indexOf(fence) : 0,
        }
      } else if (closes) {
        openFence = null
      }
      markdown.push(line)
      continue
    }
    if (openFence !== null || INDENTED_CODE_PATTERN.test(line)) {
      markdown.push(line)
      continue
    }
    if (HTML_COMMENT_START_PATTERN.test(line)) {
      openComment = !line.includes('-->')
      markdown.push(line)
      continue
    }

    if (index > tableScannedThrough && TABLE_START_PATTERN.test(line)) {
      const table = mediaTableAt(lines, index, lineStart)
      tableScannedThrough = table.end
      if (table.rows !== null) {
        flushMarkdown()
        segments.push({ id: `table:${segments.length}`, kind: 'table', rows: table.rows })
        for (; index < table.end; index += 1) lineStart += lines[index]!.length + 1
        continue
      }
    }

    const bareAttachment = attachmentFromLine(line)
    if (bareAttachment !== null) {
      flushMarkdown()
      segments.push({ id: `attachment:${segments.length}`, kind: 'attachment', ...bareAttachment })
      continue
    }

    if (!STANDALONE_VIDEO_TAG_PATTERN.test(line)) {
      markdown.push(line)
      continue
    }
    const lastCandidate = Math.min(index + VIDEO_TAG_MAX_LINES, lines.length) - 1
    let cursor = index
    while (cursor < lastCandidate && !VIDEO_TAG_CLOSE_PATTERN.test(lines[cursor]!)) {
      cursor += 1
    }
    const source = VIDEO_TAG_END_PATTERN.test(lines[cursor]!) ? videoTagSource(lines.slice(index, cursor + 1).join('\n')) : undefined
    if (source !== undefined && webUrl(source) !== null) {
      flushMarkdown()
      segments.push({
        id: `attachment:${segments.length}`,
        kind: 'attachment',
        url: source,

        media: 'video',
      })
      for (; index < cursor; index += 1) lineStart += lines[index]!.length + 1
    } else {
      markdown.push(line)
    }
  }

  flushMarkdown()
  return segments
}
let githubEmojiByAlias: ReadonlyMap<string, string> | undefined
const githubEmojiAlias = /:([a-z\d_+-]+)(?=:)/gu

export function githubEmojiAliases(text: string): ReadonlyArray<{ readonly index: number; readonly text: string; readonly emoji: string }> {
  githubEmojiByAlias ??= new Map(
    GITHUB_EMOJI_ALIASES.trim()
      .split('\n')
      .map((line) => {
        const space = line.indexOf(' ')
        return [line.slice(0, space), line.slice(space + 1)] as const
      }),
  )
  const found: { index: number; text: string; emoji: string }[] = []
  let end = 0
  for (const match of text.matchAll(githubEmojiAlias)) {
    const emoji = githubEmojiByAlias.get(match[1]!)
    if (emoji === undefined || match.index < end) continue
    end = match.index + match[0].length + 1
    found.push({ index: match.index, text: `${match[0]}:`, emoji })
  }
  return found
}
