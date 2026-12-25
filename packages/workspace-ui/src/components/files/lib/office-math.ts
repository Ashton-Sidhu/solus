// Word stores equations as OMML (m:oMath). The preview turns them into a small
// MathML tree that `math-element.ts` builds with createElementNS: tags and
// attributes come from this file, and document text only ever becomes text.

const OMML_NAMESPACES = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/math',
  'http://purl.oclc.org/ooxml/officeDocument/math',
])

export function isOmml(node: { uri: string }): boolean {
  return OMML_NAMESPACES.has(node.uri)
}

export type MathTag =
  | 'mrow' | 'mi' | 'mn' | 'mo' | 'mtext' | 'mfrac' | 'msup' | 'msub' | 'msubsup'
  | 'msqrt' | 'mroot' | 'munder' | 'mover' | 'munderover' | 'mtable' | 'mtr' | 'mtd'
  | 'mmultiscripts' | 'mprescripts' | 'mphantom'

export interface MathNode {
  tag: MathTag
  text?: string
  attrs?: Partial<Record<'mathvariant' | 'linethickness' | 'accent' | 'stretchy', string>>
  children?: MathNode[]
}

export interface OmmlElement {
  kind: 'element'
  local: string
  uri: string
  attrs: Map<string, string>
  children: ({ kind: 'text'; value: string } | OmmlElement)[]
}

const FUNCTION_APPLICATION = '\u2061'
const INTEGRALS = new Set(['\u222B', '\u222C', '\u222D', '\u222E', '\u222F', '\u2230'])
// Word stores accents as combining marks; MathML draws the spacing forms.
const SPACING_ACCENTS = new Map([
  ['\u0300', '`'], ['\u0301', '\u00B4'], ['\u0302', '\u02C6'], ['\u0303', '\u02DC'],
  ['\u0304', '\u00AF'], ['\u0305', '\u00AF'], ['\u0306', '\u02D8'], ['\u0307', '\u02D9'],
  ['\u0308', '\u00A8'], ['\u030C', '\u02C7'], ['\u20D6', '\u2190'], ['\u20D7', '\u2192'], ['\u20E1', '\u2194'],
])
const STRETCHY = { stretchy: 'true' }

const row = (children: MathNode[]): MathNode => (children.length === 1 ? children[0]! : { tag: 'mrow', children })

function op(text: string, attrs?: MathNode['attrs']): MathNode {
  const node: MathNode = { tag: 'mo', text }
  if (attrs) node.attrs = attrs
  return node
}

function elements(node: OmmlElement): OmmlElement[] {
  return node.children.filter((child): child is OmmlElement => child.kind === 'element')
}

function children(node: OmmlElement, local: string): OmmlElement[] {
  return elements(node).filter((item) => item.local === local && isOmml(item))
}

function child(node: OmmlElement, local: string): OmmlElement | undefined {
  return children(node, local)[0]
}

/** The m:val of a property such as m:fPr/m:type; '' when present without a value. */
function prop(node: OmmlElement, pr: string, name: string): string | undefined {
  const element = child(node, pr)
  const setting = element && child(element, name)
  return setting ? (setting.attrs.get('val') ?? '') : undefined
}

/** An OOXML on/off property: present without a value means on. */
function isOn(node: OmmlElement, pr: string, name: string): boolean | undefined {
  const value = prop(node, pr, name)
  return value === undefined ? undefined : !/^(0|off|false)$/.test(value)
}

function plainText(node: OmmlElement): string {
  return node.children.map((item) => (item.kind === 'text' ? item.value : plainText(item))).join('')
}

function tokens(text: string, style: 'math' | 'upright' | 'text'): MathNode[] {
  if (style === 'text') return text ? [{ tag: 'mtext', text }] : []
  if (style === 'upright' && /^\p{L}+$/u.test(text)) return [{ tag: 'mi', text, attrs: { mathvariant: 'normal' } }]
  const nodes: MathNode[] = []
  for (const [token] of text.matchAll(/\d+(?:[.,]\d+)*|\p{L}\p{M}*|\S/gu)) {
    if (/^\d/.test(token)) nodes.push({ tag: 'mn', text: token })
    else if (/^\p{L}/u.test(token)) nodes.push({ tag: 'mi', text: token })
    else nodes.push(op(token))
  }
  return nodes
}

function arg(node: OmmlElement | undefined): MathNode {
  return row(node ? content(node) : [])
}

function nonEmpty(node: MathNode | null): MathNode | null {
  return node && (node.tag !== 'mrow' || node.children?.length) ? node : null
}

function table(rows: OmmlElement[][]): MathNode {
  return {
    tag: 'mtable',
    children: rows.map((cells) => ({ tag: 'mtr', children: cells.map((cell) => ({ tag: 'mtd', children: [arg(cell)] })) })),
  }
}

function fraction(node: OmmlElement): MathNode[] {
  const type = prop(node, 'fPr', 'type')
  const num = arg(child(node, 'num'))
  const den = arg(child(node, 'den'))
  if (type === 'lin') return [num, op('/'), den]
  const frac: MathNode = { tag: 'mfrac', children: [num, den] }
  if (type === 'noBar') frac.attrs = { linethickness: '0' }
  return [frac]
}

function radical(node: OmmlElement): MathNode[] {
  const degree = child(node, 'deg')
  const base = arg(child(node, 'e'))
  if (isOn(node, 'radPr', 'degHide') || !degree || !content(degree).length) return [{ tag: 'msqrt', children: [base] }]
  return [{ tag: 'mroot', children: [base, arg(degree)] }]
}

function delimiter(node: OmmlElement): MathNode[] {
  const begin = prop(node, 'dPr', 'begChr') ?? '('
  const end = prop(node, 'dPr', 'endChr') ?? ')'
  const separator = prop(node, 'dPr', 'sepChr') ?? '|'
  const parts: MathNode[] = []
  if (begin) parts.push(op(begin, STRETCHY))
  children(node, 'e').forEach((item, index) => {
    if (index > 0 && separator) parts.push(op(separator, STRETCHY))
    parts.push(arg(item))
  })
  if (end) parts.push(op(end, STRETCHY))
  return [{ tag: 'mrow', children: parts }]
}

function nAry(node: OmmlElement): MathNode[] {
  const symbol = prop(node, 'naryPr', 'chr') || '\u222B'
  const limits = (prop(node, 'naryPr', 'limLoc') ?? (INTEGRALS.has(symbol) ? 'subSup' : 'undOvr')) === 'undOvr'
  const under = isOn(node, 'naryPr', 'subHide') ? null : nonEmpty(arg(child(node, 'sub')))
  const over = isOn(node, 'naryPr', 'supHide') ? null : nonEmpty(arg(child(node, 'sup')))
  const base = op(symbol, { stretchy: 'false' })
  let operator = base
  if (under && over) operator = { tag: limits ? 'munderover' : 'msubsup', children: [base, under, over] }
  else if (under) operator = { tag: limits ? 'munder' : 'msub', children: [base, under] }
  else if (over) operator = { tag: limits ? 'mover' : 'msup', children: [base, over] }
  return [operator, arg(child(node, 'e'))]
}

function marked(node: OmmlElement, pr: string, top: boolean, mark: string): MathNode[] {
  return [{ tag: top ? 'mover' : 'munder', children: [arg(child(node, 'e')), op(mark, STRETCHY)] }]
}

function scripted(tag: MathTag, ...parts: string[]) {
  return (node: OmmlElement): MathNode[] => [{ tag, children: parts.map((part) => arg(child(node, part))) }]
}

const CONVERTERS = new Map<string, (node: OmmlElement) => MathNode[]>([
  ['r', (node) => {
    const props = child(node, 'rPr')
    const style = props && child(props, 'nor') ? 'text' : prop(node, 'rPr', 'sty') === 'p' ? 'upright' : 'math'
    return tokens(children(node, 't').map(plainText).join(''), style)
  }],
  ['f', fraction],
  ['rad', radical],
  ['d', delimiter],
  ['nary', nAry],
  ['sSup', scripted('msup', 'e', 'sup')],
  ['sSub', scripted('msub', 'e', 'sub')],
  ['sSubSup', scripted('msubsup', 'e', 'sub', 'sup')],
  ['limLow', scripted('munder', 'e', 'lim')],
  ['limUpp', scripted('mover', 'e', 'lim')],
  ['sPre', (node) => [{
    tag: 'mmultiscripts',
    children: [arg(child(node, 'e')), { tag: 'mprescripts' }, arg(child(node, 'sub')), arg(child(node, 'sup'))],
  }]],
  ['func', (node) => [arg(child(node, 'fName')), op(FUNCTION_APPLICATION), arg(child(node, 'e'))]],
  ['acc', (node) => {
    const mark = prop(node, 'accPr', 'chr') || '\u0302'
    return [{ tag: 'mover', attrs: { accent: 'true' }, children: [arg(child(node, 'e')), op(SPACING_ACCENTS.get(mark) ?? mark)] }]
  }],
  ['bar', (node) => {
    const top = prop(node, 'barPr', 'pos') === 'top'
    return marked(node, 'barPr', top, top ? '\u00AF' : '_')
  }],
  ['groupChr', (node) => {
    const top = prop(node, 'groupChrPr', 'pos') === 'top'
    return marked(node, 'groupChrPr', top, prop(node, 'groupChrPr', 'chr') || (top ? '\u23DE' : '\u23DF'))
  }],
  ['phant', (node) => (isOn(node, 'phantPr', 'show') === false ? [{ tag: 'mphantom', children: content(node) }] : content(node))],
  ['eqArr', (node) => [table(children(node, 'e').map((item) => [item]))]],
  ['m', (node) => [table(children(node, 'mr').map((mr) => children(mr, 'e')))]],
])

function convert(node: OmmlElement): MathNode[] {
  // A Word run inside an equation (w:r) is ordinary text.
  if (!isOmml(node)) return node.local === 'r' ? tokens(plainText(node), 'text') : content(node)
  const converter = CONVERTERS.get(node.local)
  if (converter) return converter(node)
  return node.local.endsWith('Pr') ? [] : content(node)
}

function content(node: OmmlElement): MathNode[] {
  return elements(node).flatMap(convert)
}

/** Converts an m:oMath element to one MathML row. */
export function ommlToMath(node: OmmlElement): MathNode {
  return row(content(node))
}

function group(node: MathNode | undefined): string {
  const text = node ? mathText(node) : ''
  return [...text].length > 1 && !/^[([{|].*[)\]}|]$/u.test(text) ? `(${text})` : text
}

function scriptText(base: MathNode | undefined, marks: string[], scripts: (MathNode | undefined)[]): string {
  return (base ? mathText(base) : '') + scripts.map((part, index) => `${marks[index]}${group(part)}`).join('')
}

/** A linear reading of an equation, for table cells, headings and copied text. */
export function mathText(node: MathNode): string {
  const [first, second, third, fourth] = node.children ?? []
  switch (node.tag) {
    case 'mfrac':
      return `${group(first)}/${group(second)}`
    case 'msup':
    case 'mover':
      return node.attrs?.accent ? `${group(first)}${group(second)}` : scriptText(first, ['^'], [second])
    case 'msub':
    case 'munder':
      return scriptText(first, ['_'], [second])
    case 'msubsup':
    case 'munderover':
      return scriptText(first, ['_', '^'], [second, third])
    case 'msqrt':
      return `\u221A${group(first)}`
    case 'mroot':
      return `${group(second)}\u221A${group(first)}`
    case 'mmultiscripts':
      return `_${group(third)}^${group(fourth)}${group(first)}`
    case 'mtable':
      return (node.children ?? []).map((tr) => (tr.children ?? []).map(mathText).join(' & ')).join('; ')
    case 'mphantom':
      return ''
    default:
      return node.text === FUNCTION_APPLICATION ? '' : (node.text ?? (node.children ?? []).map(mathText).join(''))
  }
}
