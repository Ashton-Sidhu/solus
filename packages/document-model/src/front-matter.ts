import { Node } from '@tiptap/core'
import { z } from 'zod'


const FENCE = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/
const KEY_LINE = /^(?!-(?:\s|$))([^\s#][^:]*?):(?=\s|$)[ \t]*(.*)$/
const CONTINUATION_LINE = /^(?:[ \t]|-(?:\s|$)|#|$)/

export interface FrontMatterProperty {
  key: string
  value: string
  isEditable: boolean
}

interface Entry extends FrontMatterProperty {
  line: number
  head: string
  isQuoted: boolean
}

export function frontMatterBlock(src: string): { raw: string; yaml: string } | null {
  const match = FENCE.exec(src)
  if (!match) return null
  const yaml = match[1] ?? ''
  if (!parseEntries(yaml)) return null
  return { raw: match[0], yaml }
}

export function frontMatterProperties(yaml: string): FrontMatterProperty[] {
  return (parseEntries(yaml) ?? []).map(({ key, value, isEditable }) => ({ key, value, isEditable }))
}

export function setFrontMatterValue(yaml: string, key: string, value: string): string {
  const entry = parseEntries(yaml)?.find((candidate) => candidate.key === key)
  if (!entry?.isEditable) return yaml
  const lines = yaml.split('\n')
  const scalar = yamlScalar(value, entry.isQuoted)
  lines[entry.line] = scalar ? `${entry.head} ${scalar}` : entry.head
  return lines.join('\n')
}

export function serializeFrontMatter(yaml: string): string {
  return yaml ? `---\n${yaml}\n---` : '---\n---'
}

function parseEntries(yaml: string): Entry[] | null {
  const lines = yaml === '' ? [] : yaml.split('\n')
  const entries: Entry[] = []
  let continuation: string[] = []

  const finish = () => {
    const entry = entries.at(-1)
    if (!entry) return
    const content = continuation.filter((line) => line.trim() !== '' && !line.startsWith('#'))
    if (content.length > 0) {
      entry.isEditable = false
      entry.value = [entry.value, ...dedent(content)].filter(Boolean).join('\n')
    }
    continuation = []
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const keyMatch = KEY_LINE.exec(line)
    if (keyMatch) {
      finish()
      const rest = keyMatch[2].trimEnd()
      const scalar = readScalar(rest)
      entries.push({
        key: keyMatch[1],
        head: `${keyMatch[1]}:`,
        line: index,
        value: scalar?.value ?? rest,
        isEditable: scalar !== null,
        isQuoted: rest.startsWith('"') || rest.startsWith("'"),
      })
      continue
    }
    if (!CONTINUATION_LINE.test(line)) return null
    if (entries.length === 0 && line.trim() !== '' && !line.startsWith('#')) return null
    continuation.push(line)
  }
  finish()
  return entries
}

function readScalar(text: string): { value: string } | null {
  if (text.startsWith('"')) {
    try {
      const parsed = z.string().safeParse(JSON.parse(text))
      return parsed.success ? { value: parsed.data } : null
    } catch {
      return null
    }
  }
  if (text.startsWith("'")) {
    const single = /^'((?:[^']|'')*)'$/.exec(text)
    return single ? { value: single[1].replaceAll("''", "'") } : null
  }
  if (/^[|>[{&*!%@`#]/.test(text) || /\s#/.test(text)) return null
  return { value: text }
}

function yamlScalar(value: string, wasQuoted: boolean): string {
  if (value === '') return ''
  const opensPlain = /^[^\s\-?:,[\]{}#&*!|>'"%@`]|^[-?:]\S/.test(value)
  const isPlainSafe = opensPlain && !/\s$/.test(value) && !/:(?:\s|$)|\s#|\n/.test(value)
  return !wasQuoted && isPlainSafe ? value : JSON.stringify(value)
}

function dedent(lines: string[]): string[] {
  const indents = lines
    .filter((line) => line.trim() !== '')
    .map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0)
  const indent = indents.length ? Math.min(...indents) : 0
  return lines.map((line) => line.slice(indent))
}

export const FrontMatter = Node.create({
  name: 'frontMatter',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return { yaml: { default: '' } }
  },

  markdownTokenizer: {
    name: 'frontMatter',
    level: 'block',
    start: () => -1,
    tokenize(src, tokens) {
      if (tokens.some((token) => token.type !== 'space')) return undefined
      const block = frontMatterBlock(src)
      if (!block) return undefined
      return { type: 'frontMatter', raw: block.raw, yaml: block.yaml }
    },
  },

  parseMarkdown(token) {
    return { type: 'frontMatter', attrs: { yaml: String(token.yaml ?? '') } }
  },

  renderMarkdown(node) {
    return serializeFrontMatter(String(node.attrs?.yaml ?? ''))
  },

  renderText({ node }) {
    return serializeFrontMatter(String(node.attrs.yaml ?? ''))
  },

  parseHTML() {
    return [{ tag: 'pre[data-front-matter]', preserveWhitespace: 'full', getAttrs: (el) => ({ yaml: el.textContent ?? '' }) }]
  },

  renderHTML({ node }) {
    return ['pre', { 'data-front-matter': '' }, String(node.attrs.yaml ?? '')]
  },
})
