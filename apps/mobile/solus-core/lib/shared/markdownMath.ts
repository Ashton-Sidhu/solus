import type { Root } from 'mdast'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { unified } from 'unified'

const mathParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath, { singleDollarTextMath: true })
  .freeze()

interface MarkdownMathRange {
  start: number
  end: number
  source: string
  tex: string
  display: boolean
  inTable: boolean
}

export function markdownMathRanges(source: string): MarkdownMathRange[] {
  const ranges: MarkdownMathRange[] = []
  if (!mayContainMath(source)) return ranges
  const sourceOffset = source.startsWith('﻿') ? 1 : 0
  const visit = (node: Root | Root['children'][number], inTable = false) => {
    const table = inTable || node.type === 'tableCell'
    if (
      node.type === 'math' ||
      node.type === 'inlineMath' ||
      (node.type === 'code' && node.lang === 'math')
    ) {
      const parserStart = node.position?.start.offset
      const parserEnd = node.position?.end.offset
      if (parserStart === undefined || parserEnd === undefined) return
      const start = parserStart + sourceOffset
      const end = parserEnd + sourceOffset
      const authored = source.slice(start, end)
      if (node.type === 'code') {
        const open = /^[ \t]*(`{3,}|~{3,})/.exec(authored)?.[1]
        const close = /\n[ \t>]*(`{3,}|~{3,})[ \t\r]*$/.exec(authored)?.[1]
        if (!open || !close || open[0] !== close[0] || close.length < open.length) return
      }
      const display = node.type !== 'inlineMath' || /^(?:\$\$|\\\[)/.test(authored)
      ranges.push({ start, end, source: authored, tex: node.value, display, inTable: table })
    } else if ('children' in node) node.children.forEach((child) => visit(child, table))
  }
  visit(mathParser.parse(source))
  return ranges
}

function mayContainMath(text: string): boolean {
  return (
    mayContainDollarMath(text) ||
    text.includes('\\(') ||
    text.includes('\\[') ||
    /(?:`{3,}|~{3,})[ \t]*math\b/.test(text)
  )
}

function mayContainDollarMath(text: string): boolean {
  let opened = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\n' || char === '\r') {
      opened = false
    } else if (char === '$') {
      if (opened && text[index - 1] !== ' ') return true
      opened = true
    }
  }
  return false
}
