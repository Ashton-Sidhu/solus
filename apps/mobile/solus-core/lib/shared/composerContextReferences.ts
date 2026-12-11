import type { Nodes } from 'mdast'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const markdownParser = unified().use(remarkParse)

const COMPOSER_CONTEXT_HREF_PREFIX = 't3-context://v1/'

const CONTEXT_KIND_PATTERN = /^[a-z][a-z0-9-]{0,39}$/

const CONTEXT_ID_PATTERN = /^[a-z0-9_-]{1,128}$/i

export function formatComposerContextHref(kind: string, contextId: string): string {
  return `${COMPOSER_CONTEXT_HREF_PREFIX}${kind}/${contextId}`
}

export function parseComposerContextHref(href: string): { kind: string; contextId: string } | null {
  if (!href.startsWith(COMPOSER_CONTEXT_HREF_PREFIX)) return null
  const parts = href.slice(COMPOSER_CONTEXT_HREF_PREFIX.length).split('/')
  if (parts.length !== 2) return null
  const [kind, contextId] = parts as [string, string]
  if (!CONTEXT_KIND_PATTERN.test(kind) || !CONTEXT_ID_PATTERN.test(contextId)) return null
  return { kind, contextId }
}

const FENCE_OPENER = /^(?:`{3,}|~{3,})/

const FENCE_CLOSER = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/

function codeRanges(markdown: string) {
  const ranges: Array<{ start: number; end: number }> = []
  if (!markdown.includes('`') && !markdown.includes('~~~')) return ranges
  const sourceOffset = markdown.startsWith('\uFEFF') ? 1 : 0
  const visit = (node: Nodes) => {
    if (node.type === 'code' || node.type === 'inlineCode') {
      const parserStart = node.position?.start.offset
      const parserEnd = node.position?.end.offset
      if (parserStart === undefined || parserEnd === undefined) return
      const start = parserStart + sourceOffset
      const end = parserEnd + sourceOffset
      if (node.type === 'inlineCode') {
        ranges.push({ start, end })
        return
      }
      const source = markdown.slice(start, end)
      const opener = FENCE_OPENER.exec(source)?.[0]
      const lastLineStart = Math.max(source.lastIndexOf('\n'), source.lastIndexOf('\r')) + 1
      const closer = FENCE_CLOSER.exec(source.slice(lastLineStart))?.[1]
      if (
        opener !== undefined &&
        lastLineStart > 0 &&
        closer !== undefined &&
        closer[0] === opener[0] &&
        closer.length >= opener.length
      ) {
        ranges.push({ start, end })
      } else if (opener !== undefined) {
        ranges.push({ start, end: end + 1 })
      }
    } else if ('children' in node) {
      for (const child of node.children) visit(child)
    }
  }
  visit(markdownParser.parse(markdown))
  return ranges
}

export function isInsideMarkdownCode(markdown: string, cursor: number): boolean {
  return codeRanges(markdown).some(({ start, end }) => start < cursor && cursor < end)
}

const ATTACHMENT_ONLY_BOOTSTRAP_PROMPT =
  '[User attached one or more files without additional text. Respond using the conversation context and the attached files.]'

export function isAttachmentOnlyBootstrapPrompt(text: string): boolean {
  return text.replace(/^Ultrathink:\s*/i, '') === ATTACHMENT_ONLY_BOOTSTRAP_PROMPT
}

export function stripAttachmentOnlyBootstrapPrompt(text: string): string {
  return isAttachmentOnlyBootstrapPrompt(text)
    ? text.slice(0, -ATTACHMENT_ONLY_BOOTSTRAP_PROMPT.length).trimEnd()
    : text
}

export function restoreAttachmentOnlyBootstrapPrompt(
  text: string,
  hasAttachments: boolean,
): string {
  if (!hasAttachments) return text
  const trimmed = text.trim()
  if (trimmed.length === 0) return ATTACHMENT_ONLY_BOOTSTRAP_PROMPT
  return /^Ultrathink:\s*$/i.test(trimmed)
    ? `Ultrathink:\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`
    : text
}
