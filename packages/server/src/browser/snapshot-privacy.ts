import type { CDPSession, Frame, Page } from 'playwright-core'
import { z } from 'zod'

const FRAME_TIMEOUT_MS = 1_500
const MAX_VALUE_LENGTH = 32_768
const MAX_VALUES = 256
const MASK = '••••••••'
const valueList = z.array(z.string().max(MAX_VALUE_LENGTH)).max(MAX_VALUES)

const READ_FIELDS = `(() => {
  const roots = [document]
  const values = []
  let remaining = ${MAX_VALUE_LENGTH}
  for (const root of roots) {
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot) roots.push(element.shadowRoot)
      const field = element.localName === 'input' || element.localName === 'textarea'
      if (!field && !element.isContentEditable) continue
      const security = getComputedStyle(element).getPropertyValue('-webkit-text-security')
      if (element.type !== 'password' && (!security || security === 'none')) continue
      for (const value of field ? [element.value, element.defaultValue] : [element.textContent || '']) {
        if (!value) continue
        remaining -= value.length
        if (remaining < 0 || values.length >= ${MAX_VALUES}) return null
        values.push(value)
      }
    }
  }
  return values
})()`

export function withoutDataPayload(url: string): string {
  const delimiter = url.search(/[,;]/)
  const header = delimiter < 0 ? url : url.slice(0, delimiter)
  const decoded = header.replace(/^["']/, '')
    .replace(/\\(x[\da-f]{2}|u[\da-f]{4}|.)/gi, (_, code: string) => {
      if (code.length > 1) return String.fromCharCode(parseInt(code.slice(1), 16))
      if (code === 'n' || code === 'r' || code === 't') return ''
      if (code === 'b' || code === 'f') return ' '
      return code
    })
    .replace(/[\t\n\r]/g, '')
  let start = 0
  while (decoded.charCodeAt(start) <= 32) start++
  const match = /^data:([^;,]*)/i.exec(decoded.slice(start))
  if (!match) return url
  const type = match[1].trim()
  return /^[\w.+-]{1,64}\/[\w.+-]{1,64}$/.test(type) ? `data:${type},…` : 'data:,…'
}

function fieldPattern(values: string[]): RegExp | undefined {
  if (values.length > MAX_VALUES || values.join('').length > MAX_VALUE_LENGTH) throw new Error()
  const forms = new Map<string, boolean>()
  for (const raw of new Set(values)) {
    const normalized = raw.replace(/[\u200b\u00ad]/g, '').trim().replace(/\s+/g, ' ')
    for (const value of [raw, normalized]) {
      if (!value.trim()) continue
      const json = JSON.stringify(value).slice(1, -1)
      const yaml = value.replace(/[\\"\p{Cc}]/gu, (char) => {
        if ('\\"\b\f\n\r\t'.includes(char)) return JSON.stringify(char).slice(1, -1)
        return '\\x' + char.charCodeAt(0).toString(16).padStart(2, '0')
      })
      for (const form of [value, json, yaml]) {
        for (const literal of [form, form.replaceAll("'", "''")]) {
          forms.set(literal, value.length < 4 && forms.get(literal) !== false)
        }
      }
    }
  }
  if (!forms.size) return
  const parts = [...forms].sort(([a], [b]) => b.length - a.length).map(([form, short]) => {
    const literal = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return short ? `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])` : literal
  })
  const pattern = new RegExp(parts.join('|'), 'gu')
  pattern.test('')
  pattern.test(MASK)
  return pattern
}

const TREE_NODE = /^(\s*- (')?[^\s"':]+)( "(?:[^"\\]|\\.)*"| \/(?:.{0,1798}?\/)?)?((?: \[(?:active|aria-hidden|checked(?:=mixed)?|disabled|expanded|invalid(?:=grammar|=spelling)?|level=\d+|pressed(?:=mixed)?|selected|ref=(?:s\d+-)?(?:f\d+)?e\d+|cursor=pointer|box=-?\d+,-?\d+,\d+,\d+)\])*\2)(:.*)?$/s

function maskTree(tree: string, pattern?: RegExp): string {
  return tree.split('\n').map((line) => {
    const url = /^(\s*- \/url: )(.*)$/s.exec(line)
    if (url) line = url[1] + withoutDataPayload(url[2])
    if (!pattern) return line
    const node = TREE_NODE.exec(line)
    if (!node) return line.replace(pattern, MASK)
    const [, role, , name = '', attributes, text = ''] = node
    return role + name.replace(pattern, MASK) + attributes + text.replace(pattern, MASK)
  }).join('\n')
}

async function bounded<T>(work: Promise<T>, timeout = FRAME_TIMEOUT_MS): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), timeout)
  })
  try {
    return await Promise.race([work.catch(() => undefined), expired])
  } finally {
    clearTimeout(timer)
  }
}

async function openReader(session: CDPSession, count: number) {
  const { frameTree } = await session.send('Page.getFrameTree')
  const nodes = [frameTree]
  for (const node of nodes) {
    if (node.childFrames) nodes.push(...node.childFrames)
  }
  if (nodes.length !== count) throw new Error()
  const worlds = await Promise.all(nodes.map(({ frame }) => session.send('Page.createIsolatedWorld', {
    frameId: frame.id, worldName: 'solus-snapshot',
  })))
  return async () => Promise.all(worlds.map(async ({ executionContextId }) => {
    const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
      contextId: executionContextId, expression: READ_FIELDS, returnByValue: true,
      silent: true, timeout: FRAME_TIMEOUT_MS,
    })
    if (exceptionDetails) throw new Error()
    return valueList.parse(result.value)
  }))
}

async function checkUnreadFrames(page: Page, tree: string, unread: Frame[]): Promise<void> {
  for (const line of tree.split('\n')) {
    if (!/^\s*- '?iframe\b.*:$/s.test(line)) continue
    const attributes = TREE_NODE.exec(line)?.[4]
    const ref = attributes?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1]
    if (!ref) throw new Error()
    const element = await page.locator(`aria-ref=${ref}`).elementHandle({ timeout: FRAME_TIMEOUT_MS })
    try {
      const frame = await element.contentFrame()
      if (!frame || unread.includes(frame)) throw new Error()
    } finally {
      void element.dispose().catch(() => {})
    }
  }
}

export async function captureMaskedTree(
  page: Page, readTree: () => Promise<string>,
): Promise<{ tree: string; mask: (text: string) => string }> {
  const frames = page.frames()
  const main = page.mainFrame()
  let changed = false
  const invalidate = () => { changed = true }
  page.on('framenavigated', invalidate)
  page.on('frameattached', invalidate)
  page.on('framedetached', invalidate)
  const attachments = frames.map(async frame => {
    try {
      return await page.context().newCDPSession(frame === main ? page : frame)
    } catch (error) {
      if (error instanceof Error && error.message.includes('part of the parent frame')) return undefined
      return null
    }
  })
  try {
    const attached = await bounded(Promise.all(attachments))
    if (!attached) throw new Error()
    const sessions = new Map(frames.map((frame, i) => [frame, attached[i]]))
    if (!sessions.get(main)) throw new Error()
    const groups = new Map<Frame, Frame[]>()
    for (const frame of frames) {
      let owner = frame
      while (sessions.get(owner) === undefined) {
        const parent = owner.parentFrame()
        if (!parent || !sessions.has(parent)) throw new Error()
        owner = parent
      }
      const owned = groups.get(owner) ?? []
      owned.push(frame)
      groups.set(owner, owned)
    }
    const readers = await Promise.all([...groups].map(async ([owner, owned]) => {
      const session = sessions.get(owner)
      const read = session && await bounded(openReader(session, owned.length))
      const before = read && await bounded(read())
      if ((!read || !before) && owner === main) throw new Error()
      return { read, before, owned }
    }))
    if (changed) throw new Error()
    const tree = await bounded(readTree(), 10_000)
    if (tree === undefined || changed) throw new Error()
    const unread: Frame[] = []
    const values = await Promise.all(readers.map(async ({ read, before, owned }) => {
      if (!read || !before) {
        unread.push(...owned)
        return []
      }
      const after = await bounded(read())
      if (!after || JSON.stringify(before) !== JSON.stringify(after)) throw new Error()
      return after.flat()
    }))
    if (unread.length) {
      const safe = await bounded(checkUnreadFrames(page, tree, unread).then(() => true))
      if (!safe) throw new Error()
    }
    const current = page.frames()
    if (changed || current.length !== frames.length || current.some((frame, i) => frame !== frames[i])) throw new Error()
    const pattern = fieldPattern(values.flat())
    return {
      tree: maskTree(tree, pattern),
      mask: text => {
        const safe = text.replace(/(?<![a-z\d/])data:[^,;\s]*[,;].*/is, withoutDataPayload)
        return pattern ? safe.replace(pattern, MASK) : safe
      },
    }
  } catch {
    throw new Error('Could not check this snapshot for hidden values. Take another snapshot.')
  } finally {
    page.off('framenavigated', invalidate)
    page.off('frameattached', invalidate)
    page.off('framedetached', invalidate)
    for (const pending of attachments) void pending.then(session => session?.detach()).catch(() => {})
  }
}
