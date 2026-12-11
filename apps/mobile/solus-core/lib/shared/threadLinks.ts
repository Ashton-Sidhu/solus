import { DEFAULT_HOSTED_APP_URL } from './connectAuth'

type ScopedThreadRef = { readonly environmentId: string; readonly threadId: string }

const THREAD_LINK_PROTOCOL = 't3-thread'

const HOSTED_PREFIX = `${DEFAULT_HOSTED_APP_URL}/threads/`

const V1_PREFIX = `${THREAD_LINK_PROTOCOL}://v1/`

const V2_PREFIX = `${THREAD_LINK_PROTOCOL}://v2/`

const HOSTED_PATH = /^([A-Za-z0-9_%-]+)\/([A-Za-z0-9_%-]+)$/

export interface ThreadLink {
  readonly environmentId: string | null
  readonly threadId: string
}

function linkId(value: string): string | null {
  const id = value.trim()
  return id.length > 0 ? id : null
}

function parseHostedThreadLink(href: string): ThreadLink | null {
  const match = HOSTED_PATH.exec(href.slice(HOSTED_PREFIX.length))
  if (!match) return null
  try {
    const environmentId = linkId(decodeURIComponent(match[1]!))
    const threadId = linkId(decodeURIComponent(match[2]!))
    return environmentId === null || threadId === null ? null : { environmentId, threadId }
  } catch {
    return null
  }
}

export function parseThreadLinkHref(href: string): ThreadLink | null {
  if (href.startsWith(HOSTED_PREFIX)) return parseHostedThreadLink(href)
  if (href.startsWith(V1_PREFIX)) {
    const threadId = linkId(href.slice(V1_PREFIX.length))
    return threadId === null ? null : { environmentId: null, threadId }
  }
  if (!href.startsWith(V2_PREFIX)) return null
  const path = href.slice(V2_PREFIX.length)
  const slash = path.indexOf('/')
  if (slash < 0) return null
  const environmentId = linkId(path.slice(0, slash))
  const threadId = linkId(path.slice(slash + 1))
  return environmentId === null || threadId === null ? null : { environmentId, threadId }
}

const hostedSegment = (id: string) =>
  encodeURIComponent(id).replace(
    /[.!~*'()]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )

export function hostedThreadLink(ref: ScopedThreadRef, origin = DEFAULT_HOSTED_APP_URL): string {
  const path = `/threads/${hostedSegment(ref.environmentId)}/${hostedSegment(ref.threadId)}`
  return new URL(path, origin).toString()
}

export function hasThreadLinks(markdown: string): boolean {
  return markdown.includes(`${THREAD_LINK_PROTOCOL}://v`) || markdown.includes(HOSTED_PREFIX)
}

const HOSTED_SEGMENT = '[A-Za-z0-9_%-]+'
const HOSTED_LINK = `${HOSTED_PREFIX.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}${HOSTED_SEGMENT}/${HOSTED_SEGMENT}`
const THREAD_HREF = String.raw`t3-thread:\/\/v[12]\/`
const LABEL = String.raw`(?:\\[^\n]|[^\\[\]\n])*`
const LIST_MARKERS = String.raw`(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*`
const AFTER_QUOTE = String.raw`(?:(?<=>)[ \t]*)?`

const fencedCode = (char: '`' | '~', name: string) => {
  const bq = `${name}Bq`
  const info = char === '`' ? '[^`\\r\\n]*' : '[^\\r\\n]*'
  const closer = String.raw`[ \t]*\k<${bq}>${AFTER_QUOTE}\k<${name}>${char}*(?!${char})[ \t]*\r?$`
  return String.raw`^[ \t]*${LIST_MARKERS}(?<${bq}>(?:>(?:[ \t]*>)*)?)(?:(?<=>)[ \t]*${LIST_MARKERS})?(?<${name}>${char}{3,}(?!${char}))${info}(?=\r?$)(?:\r?\n(?!${closer})[ \t]*\k<${bq}>[^\r\n]*)*(?:\r?\n${closer})?`
}

const SPAN_LINE_BREAK = String.raw`\n(?![ \t>]*(?:\r?$|#{1,6}(?:[ \t]|\r?$)|(?:[-*+]|\d{1,9}[.)])[ \t]|\`{3,}[^\`\r\n]*\r?$|~{3,}))`

const THREAD_LINK_OUTSIDE_CODE = new RegExp(
  [
    String.raw`\\[!-/:-@[-\`{-~]`,
    fencedCode('`', 'bt'),
    fencedCode('~', 'tl'),
    String.raw`(?<span>(?<!\`)(?<spanTicks>\`+)(?!\`)(?:[^\n]|${SPAN_LINE_BREAK})*?(?<!\`)\k<spanTicks>(?!\`))`,
    String.raw`\[(?<label>${LABEL})\]\((?:<(?<angleHref>${THREAD_HREF}[^\s<>]+|${HOSTED_LINK})>|(?<href>${THREAD_HREF}[^\s>)]+|${HOSTED_LINK}))\)`,
    String.raw`\[${LABEL}\]\((?:<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)`,
    String.raw`<(?<autolink>${THREAD_HREF}[^\s<>]+|${HOSTED_LINK})>`,
    String.raw`(?<![A-Za-z0-9%/?#=&@+-])(?<bare>${HOSTED_LINK})(?![\w%/?#-])`,
  ].join('|'),
  'gm',
)

function percentDecodedThreadLinkId(threadId: string): string | null {
  try {
    const decoded = decodeURIComponent(threadId)
    return decoded === threadId ? null : linkId(decoded)
  } catch {
    return null
  }
}

export function threadLinkCandidates(link: ThreadLink, messageEnvironmentId: string): readonly ScopedThreadRef[] {
  const environmentId = link.environmentId ?? messageEnvironmentId
  const decodedId = percentDecodedThreadLinkId(link.threadId)
  const written = { environmentId, threadId: link.threadId }
  return decodedId === null ? [written] : [written, { environmentId, threadId: decodedId }]
}

type ThreadLinkGroup = 'angleHref' | 'href' | 'autolink' | 'bare' | 'label'

export function replaceThreadLinks(
  markdown: string,
  replace: (link: ThreadLink, label: string | undefined) => string | undefined,
): string {
  if (!hasThreadLinks(markdown)) return markdown
  return markdown.replace(THREAD_LINK_OUTSIDE_CODE, (source, ...args) => {
    const groups = args.at(-1) as Partial<{ [key in ThreadLinkGroup]: string }>
    const href = groups.angleHref ?? groups.href ?? groups.autolink ?? groups.bare
    const link = href === undefined ? null : parseThreadLinkHref(href)
    const label = groups.label?.replace(/\\([!-/:-@[-`{-~])/g, '$1')
    return (link && replace(link, label)) ?? source
  })
}
