import { readFile } from 'fs/promises'
import { posix } from 'path'
import { inflateRawSync } from 'zlib'
import { SaxesParser } from 'saxes'
import type { PromptFileAttachment } from './prompt-file-refs'

const OFFICE_FILE = /\.(?:doc|dot|ppt|pps|pot)[xm]$/i
const MAX_FILE_BYTES = 16 * 1024 * 1024
// Parsing runs on the host's event loop; these bound a pathological file to a few hundred ms.
const MAX_PART_BYTES = 8 * 1024 * 1024
const MAX_INFLATED_BYTES = 32 * 1024 * 1024
const MAX_ZIP_ENTRIES = 10_000
const MAX_XML_ELEMENTS = 1_000_000
const MAX_FILE_CHARS = 50_000
const MAX_CONTEXT_CHARS = 100_000
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const TEXT_POINT_TYPES = new Set(['node', 'asst'])

interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

interface Relationship {
  target: string
  type: string
  external: boolean
}

interface Segment {
  text: string
  bold?: boolean
  italic?: boolean
  link?: string
}

interface Block {
  text: string
  list?: boolean
}

// ---- Package ----

interface ZipEntry {
  method: number
  offset: number
  compressedSize: number
  size: number
}

function zipDirectory(zip: Buffer): Map<string, ZipEntry> {
  let end = -1
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 0xffff - 22); at--) {
    if (zip.readUInt32LE(at) === 0x06054b50) { end = at; break }
  }
  if (end < 0) throw new Error('not a zip archive')
  const count = zip.readUInt16LE(end + 10)
  if (count > MAX_ZIP_ENTRIES) throw new Error('too many zip entries')
  const entries = new Map<string, ZipEntry>()
  let at = zip.readUInt32LE(end + 16)
  for (let index = 0; index < count; index++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw new Error('damaged zip directory')
    const nameLength = zip.readUInt16LE(at + 28)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    // Bit 0 marks an encrypted entry, which has no readable XML.
    if (!(zip.readUInt16LE(at + 8) & 1)) {
      entries.set(name, {
        method: zip.readUInt16LE(at + 10),
        compressedSize: zip.readUInt32LE(at + 20),
        size: zip.readUInt32LE(at + 24),
        offset: zip.readUInt32LE(at + 42),
      })
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return entries
}

function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' }
  const stack = [root]
  const top = () => stack[stack.length - 1] ?? root
  let elements = 0
  const parser = new SaxesParser({ xmlns: true })
  parser.on('error', (error) => { throw error })
  parser.on('opentag', (tag) => {
    if (++elements > MAX_XML_ELEMENTS) throw new Error('too many XML elements')
    const attrs: Record<string, string> = {}
    for (const attr of Object.values(tag.attributes)) {
      if (attr.prefix === 'xmlns' || attr.name === 'xmlns') continue
      attrs[attr.uri === REL_NS ? `r:${attr.local}` : attr.local] = attr.value
    }
    const node: XmlNode = { name: tag.local, attrs, children: [], text: '' }
    top().children.push(node)
    stack.push(node)
  })
  parser.on('closetag', () => { stack.pop() })
  parser.on('text', (text) => {
    // Only text runs carry document text; whitespace between elements is layout.
    if (top().name === 't') top().text += text
  })
  parser.write(xml.replace(/^﻿/, '')).close()
  return root
}

function officePackage(zip: Buffer) {
  const entries = zipDirectory(zip)
  let inflated = 0
  const parsed = new Map<string, XmlNode>()
  const xml = (path: string): XmlNode => {
    const cached = parsed.get(path)
    if (cached) return cached
    const entry = entries.get(path)
    if (!entry) throw new Error(`missing part ${path}`)
    if (entry.size > MAX_PART_BYTES || (inflated += entry.size) > MAX_INFLATED_BYTES) throw new Error(`part too large ${path}`)
    if (entry.offset + 30 > zip.length || zip.readUInt32LE(entry.offset) !== 0x04034b50) throw new Error(`damaged part ${path}`)
    const start = entry.offset + 30 + zip.readUInt16LE(entry.offset + 26) + zip.readUInt16LE(entry.offset + 28)
    const data = zip.subarray(start, start + entry.compressedSize)
    let bytes: Buffer
    if (entry.method === 0) bytes = data
    // A declared size that lies about the real one stops the inflate instead of filling memory.
    else if (entry.method === 8) bytes = inflateRawSync(data, { maxOutputLength: Math.max(entry.size, 1) })
    else throw new Error(`unsupported compression in ${path}`)
    const node = parseXml(bytes.toString('utf8'))
    parsed.set(path, node)
    return node
  }
  const optionalXml = (path: string) => (entries.has(path) ? xml(path) : undefined)
  const rels = (part: string): Map<string, Relationship> => {
    const dir = posix.dirname(part)
    const relsPath = posix.join(dir === '.' ? '' : dir, '_rels', `${posix.basename(part)}.rels`)
    const found = new Map<string, Relationship>()
    const doc = optionalXml(relsPath)
    if (!doc) return found
    for (const rel of descendants(doc, 'Relationship')) {
      const { Id: id, Target: target, Type: type = '', TargetMode: mode } = rel.attrs
      if (!id || !target) continue
      const external = mode === 'External'
      found.set(id, { target: external ? target : resolvePart(part, target), type, external })
    }
    return found
  }
  return { xml, optionalXml, rels }
}

type OfficePackage = ReturnType<typeof officePackage>

function resolvePart(from: string, target: string): string {
  let decoded = target
  try { decoded = decodeURIComponent(target) } catch { /* keep the literal target */ }
  if (decoded.startsWith('/')) return posix.normalize(decoded.slice(1))
  const dir = posix.dirname(from)
  return posix.normalize(posix.join(dir === '.' ? '' : dir, decoded))
}

// ---- XML helpers ----

function elementsOf(node: XmlNode | undefined): XmlNode[] {
  return node?.children ?? []
}

function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return elementsOf(node).find((element) => element.name === name)
}

function path(node: XmlNode | undefined, ...names: string[]): XmlNode | undefined {
  return names.reduce<XmlNode | undefined>((current, name) => child(current, name), node)
}

function* descendants(node: XmlNode, name: string): Generator<XmlNode> {
  const pending = elementsOf(node).toReversed()
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (next.name === name) yield next
    else pending.push(...elementsOf(next).toReversed())
  }
}

function textOf(node: XmlNode | undefined): string {
  if (!node) return ''
  return node.text + node.children.map(textOf).join('')
}

function isOn(flag: XmlNode | undefined): boolean {
  return flag !== undefined && !['0', 'false', 'off'].includes(flag.attrs.val ?? 'true')
}

function isHidden(node: XmlNode): boolean {
  return elementsOf(node).some((element) =>
    (element.name === 'docPr' || element.name === 'cNvPr') && ['1', 'true'].includes(element.attrs.hidden ?? ''))
}

// ---- Markdown ----

function inlineMarkdown(segments: Segment[]): string {
  const merged: Segment[] = []
  for (const segment of segments) {
    const last = merged[merged.length - 1]
    if (last && !!last.bold === !!segment.bold && !!last.italic === !!segment.italic && last.link === segment.link) last.text += segment.text
    else merged.push({ ...segment })
  }
  return merged.map(({ text, bold, italic, link }) => {
    const [, lead = '', core = '', trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? []
    if (!core) return text
    const mark = bold && italic ? '***' : bold ? '**' : italic ? '*' : ''
    const body = link ? `[${core}](${link})` : core
    return `${lead}${mark}${body}${mark}${trail}`
  }).join('')
}

function markdownTable(rows: string[][]): string {
  const width = Math.max(0, ...rows.map((row) => row.length))
  if (!width || rows.every((row) => row.every((cell) => !cell.trim()))) return ''
  const line = (row: string[]) =>
    `| ${Array.from({ length: width }, (_, index) => (row[index] ?? '').trim().replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')).join(' | ')} |`
  const [header = [], ...body] = rows
  return [line(header), `| ${Array<string>(width).fill('---').join(' | ')} |`, ...body.map(line)].join('\n')
}

function joinBlocks(blocks: Block[]): string {
  let text = ''
  let previous: Block | undefined
  for (const block of blocks) {
    if (!block.text) continue
    if (text) text += previous?.list && block.list ? '\n' : '\n\n'
    text += block.text
    previous = block
  }
  return text
}

function skippedPart(path: string): Block {
  return { text: `[Skipped document part: ${path}]` }
}

// ---- DrawingML text, shared by slides and SmartArt ----

function drawingParagraph(paragraph: XmlNode, rels?: Map<string, Relationship>): string {
  const segments: Segment[] = []
  for (const element of elementsOf(paragraph)) {
    if (element.name === 'br') segments.push({ text: '\n' })
    else if (element.name === 'r' || element.name === 'fld') {
      const props = child(element, 'rPr')
      const linkId = child(props, 'hlinkClick')?.attrs['r:id']
      const link = linkId ? rels?.get(linkId) : undefined
      segments.push({
        text: textOf(child(element, 't')),
        bold: ['1', 'true'].includes(props?.attrs.b ?? ''),
        italic: ['1', 'true'].includes(props?.attrs.i ?? ''),
        link: link?.external ? link.target : undefined,
      })
    }
  }
  return inlineMarkdown(segments).trim()
}

// SmartArt keeps its text in a separate data part. Its points form an outline through
// parOf connections, ordered by srcOrd, starting from the point of type doc.
function smartArtOutline(data: XmlNode): Block[] {
  const points = new Map<string, XmlNode>()
  for (const point of descendants(data, 'pt')) if (point.attrs.modelId) points.set(point.attrs.modelId, point)
  const childrenOf = new Map<string, { id: string; order: number }[]>()
  for (const link of descendants(data, 'cxn')) {
    const { srcId, destId, srcOrd, type = 'parOf' } = link.attrs
    if (type !== 'parOf' || !srcId || !destId) continue
    const list = childrenOf.get(srcId) ?? []
    list.push({ id: destId, order: Number(srcOrd) || 0 })
    childrenOf.set(srcId, list)
  }
  const blocks: Block[] = []
  const emit = (point: XmlNode, depth: number) => {
    if (!TEXT_POINT_TYPES.has(point.attrs.type ?? 'node')) return
    for (const paragraph of elementsOf(child(point, 't')).filter((element) => element.name === 'p')) {
      const text = drawingParagraph(paragraph).replace(/\n/g, ' ')
      if (text) blocks.push({ text: `${'  '.repeat(depth)}- ${text}`, list: true })
    }
  }
  const pending = [...points.values()]
    .filter((point) => point.attrs.type === 'doc')
    .map((point) => ({ id: point.attrs.modelId ?? '', depth: -1 }))
    .reverse()
  for (let next = pending.pop(); next; next = pending.pop()) {
    const point = points.get(next.id)
    // Deleting each point as it is read ends a connection loop in a damaged file.
    if (!point || !points.delete(next.id)) continue
    emit(point, Math.max(next.depth, 0))
    const kids = (childrenOf.get(next.id) ?? []).sort((a, b) => a.order - b.order)
    for (const kid of kids.reverse()) pending.push({ id: kid.id, depth: next.depth + 1 })
  }
  for (const point of points.values()) emit(point, 0)
  return blocks
}

function smartArtBlocks(pkg: OfficePackage, rels: Map<string, Relationship>, relIds: XmlNode, seen: Set<string>): Block[] {
  const rel = relIds.attrs['r:dm'] ? rels.get(relIds.attrs['r:dm']) : undefined
  if (!rel || rel.external || seen.has(rel.target)) return []
  seen.add(rel.target)
  try {
    return smartArtOutline(pkg.xml(rel.target))
  } catch {
    return [skippedPart(rel.target)]
  }
}

// ---- Word ----

// Text boxes and SmartArt drawn at a point in a paragraph, after the first `at` segments.
interface Embedded {
  at: number
  blocks: Block[]
}

interface WordContext {
  pkg: OfficePackage
  rels: Map<string, Relationship>
  styles: Map<string, WordStyle>
  listFormat: (numId: string, level: number) => { format: string; start: number } | undefined
  counters: Map<string, number[]>
  diagrams: Set<string>
}

interface WordStyle {
  heading?: number
  numPr?: XmlNode
}

function wordStyles(styles: XmlNode | undefined): Map<string, WordStyle> {
  const found = new Map<string, WordStyle>()
  for (const style of styles ? descendants(styles, 'style') : []) {
    const id = style.attrs.styleId
    if (!id) continue
    const name = child(style, 'name')?.attrs.val?.toLowerCase() ?? ''
    const outline = path(style, 'pPr', 'outlineLvl')?.attrs.val
    const level = name === 'title' ? 1 : Number(/^heading ([1-9])$/.exec(name)?.[1] ?? (outline ? Number(outline) + 1 : NaN))
    found.set(id, { heading: level <= 9 ? level : undefined, numPr: path(style, 'pPr', 'numPr') })
  }
  return found
}

function wordNumbering(numbering: XmlNode | undefined): WordContext['listFormat'] {
  const abstracts = new Map<string, XmlNode>()
  const nums = new Map<string, XmlNode>()
  for (const element of elementsOf(path(numbering, 'numbering'))) {
    if (element.name === 'abstractNum' && element.attrs.abstractNumId) abstracts.set(element.attrs.abstractNumId, element)
    if (element.name === 'num' && element.attrs.numId) nums.set(element.attrs.numId, element)
  }
  return (numId, level) => {
    const num = nums.get(numId)
    const abstractId = child(num, 'abstractNumId')?.attrs.val
    const abstract = abstractId ? abstracts.get(abstractId) : undefined
    const levelNode = elementsOf(abstract).find((element) => element.name === 'lvl' && Number(element.attrs.ilvl) === level)
    if (!levelNode) return undefined
    const override = elementsOf(num).find((element) => element.name === 'lvlOverride' && Number(element.attrs.ilvl) === level)
    const start = Number(child(override, 'startOverride')?.attrs.val ?? child(levelNode, 'start')?.attrs.val ?? 1)
    return { format: child(levelNode, 'numFmt')?.attrs.val ?? 'decimal', start }
  }
}

function wordListMarker(props: XmlNode | undefined, style: WordStyle | undefined, ctx: WordContext): string | undefined {
  const own = child(props, 'numPr')
  const numId = child(own, 'numId')?.attrs.val ?? child(style?.numPr, 'numId')?.attrs.val
  if (!numId || numId === '0') return undefined
  const level = Number(child(own, 'ilvl')?.attrs.val ?? child(style?.numPr, 'ilvl')?.attrs.val ?? 0)
  const found = ctx.listFormat(numId, level)
  const indent = '  '.repeat(level)
  if (!found || found.format === 'bullet') return `${indent}- `
  if (found.format === 'none') return indent
  const counters = ctx.counters.get(numId) ?? []
  counters[level] = counters[level] === undefined ? found.start : counters[level] + 1
  counters.length = level + 1
  ctx.counters.set(numId, counters)
  return `${indent}${counters[level]}. `
}

function wordRuns(node: XmlNode, ctx: WordContext, segments: Segment[], nested: Embedded[], link?: string) {
  for (const element of elementsOf(node)) {
    switch (element.name) {
      case 'r':
        wordRun(element, ctx, segments, nested, link)
        break
      case 'hyperlink': {
        const rel = element.attrs['r:id'] ? ctx.rels.get(element.attrs['r:id']) : undefined
        wordRuns(element, ctx, segments, nested, rel?.external ? rel.target : link)
        break
      }
      case 'AlternateContent': {
        const choice = child(element, 'Choice')
        if (choice) wordRuns(choice, ctx, segments, nested, link)
        break
      }
      case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'fldSimple': case 'sdt': case 'sdtContent': case 'bdo': case 'dir':
        wordRuns(element, ctx, segments, nested, link)
        break
    }
  }
}

function wordRun(run: XmlNode, ctx: WordContext, segments: Segment[], nested: Embedded[], link?: string) {
  const props = child(run, 'rPr')
  if (isOn(child(props, 'vanish'))) return
  const format = { bold: isOn(child(props, 'b')), italic: isOn(child(props, 'i')), link }
  const content = (container: XmlNode) => {
    for (const element of elementsOf(container)) {
      switch (element.name) {
        case 't': segments.push({ text: textOf(element), ...format }); break
        case 'tab': case 'ptab': segments.push({ text: '\t' }); break
        case 'br': case 'cr': if (!element.attrs.type || element.attrs.type === 'textWrapping') segments.push({ text: '\n' }); break
        case 'noBreakHyphen': segments.push({ text: '-', ...format }); break
        case 'drawing': case 'pict': case 'object': {
          const blocks: Block[] = []
          wordEmbedded(element, ctx, blocks)
          if (blocks.length) nested.push({ at: segments.length, blocks })
          break
        }
        case 'AlternateContent': { const choice = child(element, 'Choice'); if (choice) content(choice); break }
      }
    }
  }
  content(run)
}

// Text boxes and SmartArt sit inside a run, but read as their own paragraphs after it.
function wordEmbedded(node: XmlNode, ctx: WordContext, nested: Block[]) {
  for (const element of elementsOf(node)) {
    if (isHidden(element)) continue
    if (element.name === 'txbxContent') wordBlocks(element, ctx, nested)
    else if (element.name === 'relIds') nested.push(...smartArtBlocks(ctx.pkg, ctx.rels, element, ctx.diagrams))
    else if (element.name === 'AlternateContent') { const choice = child(element, 'Choice'); if (choice) wordEmbedded(choice, ctx, nested) }
    else wordEmbedded(element, ctx, nested)
  }
}

function wordParagraph(paragraph: XmlNode, ctx: WordContext, out: Block[]) {
  const segments: Segment[] = []
  const embedded: Embedded[] = []
  wordRuns(paragraph, ctx, segments, embedded)
  const props = child(paragraph, 'pPr')
  const styleId = child(props, 'pStyle')?.attrs.val
  const style = styleId ? ctx.styles.get(styleId) : undefined
  const marker = wordListMarker(props, style, ctx)
  const outline = child(props, 'outlineLvl')?.attrs.val
  const heading = outline !== undefined && Number(outline) < 9 ? Number(outline) + 1 : style?.heading
  let from = 0
  let first = true
  const flush = (to: number) => {
    const text = inlineMarkdown(segments.slice(from, to)).trim()
    from = to
    if (!text) return
    if (heading) out.push({ text: `${'#'.repeat(Math.min(heading, 6))} ${text.replace(/\s*\n\s*/g, ' ')}` })
    else if (marker !== undefined) out.push({ text: (first ? marker : ' '.repeat(marker.length)) + text, list: true })
    else out.push({ text })
    first = false
  }
  // Word draws an inline diagram or text box where it is anchored, so the paragraph splits there.
  for (const { at, blocks } of embedded) {
    flush(at)
    out.push(...blocks)
  }
  flush(segments.length)
}

function wordTable(table: XmlNode, ctx: WordContext): string {
  const rows: string[][] = []
  for (const row of elementsOf(table).filter((element) => element.name === 'tr')) {
    const cells: string[] = []
    for (const cell of elementsOf(row).filter((element) => element.name === 'tc')) {
      const props = child(cell, 'tcPr')
      const merge = child(props, 'vMerge')
      const blocks: Block[] = []
      if (!merge || merge.attrs.val === 'restart') wordBlocks(cell, ctx, blocks)
      cells.push(blocks.map((block) => block.text).filter(Boolean).join('<br>'))
      for (let span = Number(child(props, 'gridSpan')?.attrs.val ?? 1); span > 1; span--) cells.push('')
    }
    rows.push(cells)
  }
  return markdownTable(rows)
}

function wordBlocks(container: XmlNode, ctx: WordContext, out: Block[]) {
  for (const element of elementsOf(container)) {
    switch (element.name) {
      case 'p': wordParagraph(element, ctx, out); break
      case 'tbl': out.push({ text: wordTable(element, ctx) }); break
      case 'sdt': { const content = child(element, 'sdtContent'); if (content) wordBlocks(content, ctx, out); break }
      case 'customXml': case 'ins': case 'moveTo': wordBlocks(element, ctx, out); break
      case 'AlternateContent': { const choice = child(element, 'Choice'); if (choice) wordBlocks(choice, ctx, out); break }
    }
  }
}

function wordText(pkg: OfficePackage, main: string, document: XmlNode): string {
  const rels = pkg.rels(main)
  const partOfType = (suffix: string) => [...rels.values()].find((rel) => !rel.external && rel.type.endsWith(suffix))?.target
  const optional = (part: string | undefined) => {
    try { return part ? pkg.optionalXml(part) : undefined } catch { return undefined }
  }
  const ctx: WordContext = {
    pkg,
    rels,
    styles: wordStyles(optional(partOfType('/styles'))),
    listFormat: wordNumbering(optional(partOfType('/numbering'))),
    counters: new Map(),
    diagrams: new Set(),
  }
  const blocks: Block[] = []
  const body = path(document, 'document', 'body')
  if (body) wordBlocks(body, ctx, blocks)
  return joinBlocks(blocks)
}

// ---- PowerPoint ----

interface SlideContext {
  pkg: OfficePackage
  rels: Map<string, Relationship>
  diagrams: Set<string>
}

function slideTextFrame(frame: XmlNode, ctx: SlideContext): Block[] {
  const placeholder = path(frame, 'nvSpPr', 'nvPr', 'ph')
  const kind = placeholder ? placeholder.attrs.type ?? 'obj' : undefined
  const isTitle = kind === 'title' || kind === 'ctrTitle'
  const bulletsByDefault = kind === 'obj' || kind === 'body'
  const counters: number[] = []
  const lines: string[] = []
  for (const paragraph of elementsOf(child(frame, 'txBody')).filter((element) => element.name === 'p')) {
    const text = drawingParagraph(paragraph, ctx.rels)
    if (!text) continue
    if (isTitle) { lines.push(`### ${text.replace(/\s*\n\s*/g, ' ')}`); continue }
    const props = child(paragraph, 'pPr')
    const level = Math.min(Number(props?.attrs.lvl ?? 0) || 0, 8)
    const indent = '  '.repeat(level)
    const autoNumber = child(props, 'buAutoNum')
    let marker = ''
    if (autoNumber) {
      counters[level] = counters[level] === undefined ? Number(autoNumber.attrs.startAt ?? 1) : counters[level] + 1
      counters.length = level + 1
      marker = `${indent}${counters[level]}. `
    } else if (child(props, 'buChar') || child(props, 'buBlip') || (bulletsByDefault && !child(props, 'buNone'))) {
      marker = `${indent}- `
    }
    lines.push(marker + text)
  }
  return lines.length ? [{ text: lines.join('\n') }] : []
}

function slideTable(table: XmlNode): string {
  return markdownTable(elementsOf(table).filter((element) => element.name === 'tr').map((row) =>
    elementsOf(row).filter((element) => element.name === 'tc').map((cell) =>
      cell.attrs.hMerge || cell.attrs.vMerge
        ? ''
        : elementsOf(child(cell, 'txBody')).filter((element) => element.name === 'p').map((paragraph) => drawingParagraph(paragraph)).filter(Boolean).join('<br>'))))
}

function slideTree(tree: XmlNode, ctx: SlideContext, out: Block[]) {
  for (const element of elementsOf(tree)) {
    switch (element.name) {
      case 'sp':
        if (!isHidden(child(element, 'nvSpPr') ?? element)) out.push(...slideTextFrame(element, ctx))
        break
      case 'grpSp':
        if (!isHidden(child(element, 'nvGrpSpPr') ?? element)) slideTree(element, ctx, out)
        break
      case 'graphicFrame': {
        if (isHidden(child(element, 'nvGraphicFramePr') ?? element)) break
        const data = path(element, 'graphic', 'graphicData')
        const table = child(data, 'tbl')
        const relIds = child(data, 'relIds')
        if (table) out.push({ text: slideTable(table) })
        else if (relIds) out.push(...smartArtBlocks(ctx.pkg, ctx.rels, relIds, ctx.diagrams))
        break
      }
      case 'AlternateContent': {
        const choice = child(element, 'Choice')
        if (choice) slideTree(choice, ctx, out)
        break
      }
    }
  }
}

function slideNotes(pkg: OfficePackage, rels: Map<string, Relationship>): string {
  const notesPart = [...rels.values()].find((rel) => !rel.external && rel.type.endsWith('/notesSlide'))?.target
  if (!notesPart) return ''
  try {
    const tree = path(pkg.xml(notesPart), 'notes', 'cSld', 'spTree')
    const bodies = tree ? [...descendants(tree, 'sp')].filter((frame) => path(frame, 'nvSpPr', 'nvPr', 'ph')?.attrs.type === 'body') : []
    return bodies.flatMap((frame) => elementsOf(child(frame, 'txBody')))
      .filter((element) => element.name === 'p')
      .map((paragraph) => drawingParagraph(paragraph))
      .filter(Boolean)
      .join('\n')
  } catch {
    return ''
  }
}

function presentationText(pkg: OfficePackage, main: string, presentation: XmlNode): string {
  const rels = pkg.rels(main)
  const slides = elementsOf(path(presentation, 'presentation', 'sldIdLst')).map((slide) => rels.get(slide.attrs['r:id'] ?? '')?.target)
  const sections: string[] = []
  let length = 0
  slides.forEach((slidePart, index) => {
    if (!slidePart || length > MAX_FILE_CHARS) return
    const blocks: Block[] = []
    try {
      const slide = path(pkg.xml(slidePart), 'sld')
      if (!slide || slide.attrs.show === '0' || slide.attrs.show === 'false') return
      const slideRels = pkg.rels(slidePart)
      const tree = path(slide, 'cSld', 'spTree')
      if (tree) slideTree(tree, { pkg, rels: slideRels, diagrams: new Set() }, blocks)
      const notes = slideNotes(pkg, slideRels)
      if (notes) blocks.push({ text: `Speaker notes:\n${notes}` })
    } catch {
      blocks.push(skippedPart(slidePart))
    }
    const body = joinBlocks(blocks)
    if (!body) return
    sections.push(`## Slide ${index + 1}\n\n${body}`)
    length += body.length
  })
  return sections.join('\n\n')
}

// ---- Entry points ----

/** Markdown text of a Word or PowerPoint file, or null when the file is not one Solus can read. */
export function officeDocumentText(bytes: Buffer): string | null {
  const pkg = officePackage(bytes)
  const main = [...pkg.rels('').values()].find((rel) => !rel.external && rel.type.endsWith('/officeDocument'))?.target
  if (!main) return null
  const document = pkg.xml(main)
  const root = elementsOf(document)[0]?.name
  if (root === 'document') return wordText(pkg, main, document)
  if (root === 'presentation') return presentationText(pkg, main, document)
  return null
}

async function officeBlock(file: PromptFileAttachment): Promise<string | null> {
  if (!OFFICE_FILE.test(file.name) || file.size > MAX_FILE_BYTES) return null
  try {
    let text = officeDocumentText(await readFile(file.path))?.trim()
    if (!text) return null
    if (text.length > MAX_FILE_CHARS) text = `${text.slice(0, MAX_FILE_CHARS)}\n… (the rest of this document was left out; read the attached file for all of it)`
    return `[Referenced Office Document: ${file.name}]\nText of the attached file as Markdown:\n\n${text}`
  } catch {
    return null
  }
}

export async function withOfficeText(prompt: string, files: readonly PromptFileAttachment[] | undefined): Promise<string> {
  const blocks = (await Promise.all((files ?? []).map(officeBlock))).filter((block) => block !== null)
  if (!blocks.length) return prompt
  let context = blocks.join('\n\n')
  if (context.length > MAX_CONTEXT_CHARS) context = `${context.slice(0, MAX_CONTEXT_CHARS)}\n… (more Office text was left out; read the attached files for all of it)`
  return `${prompt}\n\n${context}`
}
