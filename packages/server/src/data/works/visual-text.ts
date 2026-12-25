import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { MAX_REPLY_VISUAL_TEXT } from '@solus/contracts/session-history'

type HtmlNode = DefaultTreeAdapterTypes.Node

const UNSHOWN = new Set(['head', 'script', 'style', 'template', 'noscript', 'title', 'desc', 'metadata', 'iframe', 'object', 'canvas', 'select', 'datalist'])
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'font', 'i', 'kbd', 'label', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'tspan', 'u', 'var'])
const HIDDEN_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important\s*)?(?:;|$)/i
const MAX_DEPTH = 256

function isUnshown(element: DefaultTreeAdapterTypes.Element): boolean {
  if (UNSHOWN.has(element.tagName)) return true
  return element.attrs.some(({ name, value }) =>
    name === 'hidden' || (name === 'style' && HIDDEN_STYLE.test(value))
    || (element.tagName === 'input' && name === 'type' && value.toLowerCase() === 'hidden'))
}

export function staticVisualText(html: string): string {
  const parts: string[] = []
  let length = 0
  const walk = (node: HtmlNode, depth: number) => {
    if (length > MAX_REPLY_VISUAL_TEXT || depth > MAX_DEPTH) return
    if (node.nodeName === '#text' && 'value' in node) {
      parts.push(node.value)
      length += node.value.length
      return
    }
    if (!('childNodes' in node)) return
    const isElement = 'tagName' in node
    if (isElement && isUnshown(node)) return
    const separates = isElement && !INLINE.has(node.tagName)
    if (separates) parts.push(' ')
    for (const child of node.childNodes) walk(child, depth + 1)
    if (separates) parts.push(' ')
  }
  walk(parse(html), 0)
  return parts.join('').replace(/\s+/g, ' ').trim().slice(0, MAX_REPLY_VISUAL_TEXT)
}
