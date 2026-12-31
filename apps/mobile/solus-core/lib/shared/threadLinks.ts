import { SESSION_URL_SOURCE, parseSessionHref } from '@solus/contracts/session-link'

const SESSION_LINK = /session:\/\/(?:open|ref)\?/

export interface ThreadLink {
  readonly environmentId: string | null
  readonly threadId: string
}

export function parseThreadLinkHref(href: string): ThreadLink | null {
  const link = hasThreadLinks(href) ? parseSessionHref(href) : null
  return link && { environmentId: link.serverId, threadId: link.sessionId }
}

export function hasThreadLinks(markdown: string): boolean {
  return SESSION_LINK.test(markdown)
}

const HREF = SESSION_LINK.source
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
    String.raw`\[(?<label>${LABEL})\]\((?:<(?<angleHref>${HREF}[^\s<>]+)>|(?<href>${HREF}[^\s>)]+))\)`,
    String.raw`\[${LABEL}\]\((?:<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)`,
    String.raw`<(?<autolink>${HREF}[^\s<>]+)>`,
    String.raw`(?<![A-Za-z0-9%/?#=&@+-])(?<bare>${SESSION_URL_SOURCE})`,
  ].join('|'),
  'gm',
)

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
