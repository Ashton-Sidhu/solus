
import { parsePersonMentionHref } from '@solus/contracts/mentions'

export type Segment =
  | { kind: 'plain'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'mention'; text: string }
  | { kind: 'person'; text: string; userId: string; name: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'image'; text: string; href: string }

export type Block =
  | { kind: 'text'; segments: Segment[] }
  | { kind: 'quote'; text: string }

const INLINE = [
  { kind: 'code', re: /`([^`\n]+)`/ },
  { kind: 'assetImage', re: /!\[([^\]\n]*)\]\((asset:\/\/[a-f0-9]{64}\.(?:png|jpg|gif|webp))\)/i },
  { kind: 'assetFile', re: /\[([^\]\n]+)\]\((asset:\/\/[a-f0-9]{64}\.[a-z0-9][a-z0-9+_-]{0,15})\)/i },
  { kind: 'image', re: /!\[[^\]\n]*\]\([^\s)]*\)/ },
  { kind: 'person', re: /\[(@(?:\\.|[^\]\\\n])*)\]\((person:\/\/ref\?[^)\s]*)\)/ },
  { kind: 'mdLink', re: /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/ },
  { kind: 'bareLink', re: /(https?:\/\/[^\s<>()]+)/ },
  { kind: 'bold', re: /\*\*([^*\n]+)\*\*/ },
  { kind: 'italic', re: /(?:\*([^*\n]+)\*|_([^_\n]+)_)/ },
  { kind: 'mention', re: /@([A-Za-z0-9][A-Za-z0-9._-]*)/ },
] as const

function personSegment(raw: string, label: string, href: string): Segment {
  const mention = parsePersonMentionHref(href, label)
  return mention ? { kind: 'person', text: `@${mention.name}`, ...mention } : { kind: 'plain', text: raw }
}

function nextMatch(text: string): { index: number; length: number; segment: Segment } | null {
  let best: { index: number; length: number; segment: Segment } | null = null
  for (const { kind, re } of INLINE) {
    const match = re.exec(text)
    if (!match) continue
    if (best && match.index >= best.index) continue
    const [raw, first, second] = match
    const segment: Segment =
      kind === 'code'
        ? { kind: 'code', text: first }
        : kind === 'assetImage'
          ? { kind: 'image', text: first || 'pasted image', href: second }
        : kind === 'assetFile'
          ? { kind: 'link', text: first || 'attachment', href: second }
        : kind === 'image'
          ? { kind: 'plain', text: raw }
        : kind === 'person'
          ? personSegment(raw, first, second)
          : kind === 'mdLink'
            ? { kind: 'link', text: first, href: second }
            : kind === 'bareLink'
              ? { kind: 'link', text: first, href: first }
              : kind === 'bold'
                ? { kind: 'bold', text: first }
                : kind === 'italic'
                  ? { kind: 'italic', text: first ?? second }
                  : { kind: 'mention', text: raw }
    best = { index: match.index, length: raw.length, segment }
  }
  return best
}

export function parseInline(text: string): Segment[] {
  const segments: Segment[] = []
  let rest = text
  while (rest) {
    const match = nextMatch(rest)
    if (!match) break
    if (match.index > 0) segments.push({ kind: 'plain', text: rest.slice(0, match.index) })
    segments.push(match.segment)
    rest = rest.slice(match.index + match.length)
  }
  if (rest) segments.push({ kind: 'plain', text: rest })
  return segments
}

export function parseCommentText(text: string): Block[] {
  const blocks: Block[] = []
  for (const line of text.split('\n')) {
    const quote = /^>\s?(?!>)(.*)$/.exec(line)
    if (quote) {
      blocks.push({ kind: 'quote', text: quote[1] })
      continue
    }
    const previous = blocks[blocks.length - 1]
    if (previous?.kind === 'text') {
      previous.segments.push({ kind: 'plain', text: '\n' }, ...parseInline(line))
      continue
    }
    blocks.push({ kind: 'text', segments: parseInline(line) })
  }
  return blocks
}

export function plainText(text: string): string {
  return parseCommentText(text)
    .map((block) => (block.kind === 'quote' ? block.text : block.segments.map((segment) => segment.text).join('')))
    .join(' ')
    .trim()
}
