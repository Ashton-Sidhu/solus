import { createHash } from 'node:crypto'
import { selectWork, type HistoryWorkIndex } from './conversation-turns'
import type { Activity } from '@solus/contracts/activity'
import { startsHistoryTurn, type HistoryBlock, type SessionHistoryPage, type SessionLoadMessage, type WireSessionLoadMessage } from '@solus/contracts/session-history'

const MAX_MANIFEST_ENTRIES = 128
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024
const MAX_MANIFEST_ENTRY_BYTES = 4 * 1024 * 1024

interface CachedManifestBlock {
  hash: string
  count: number
  rows: WireSessionLoadMessage[]
}

interface CachedManifestEntry {
  work?: HistoryWorkIndex
  layoutRevision?: number
  before: SessionHistoryPage['before']
  historyRevision: SessionHistoryPage['historyRevision']
  turnDiffs: SessionHistoryPage['turnDiffs']
  blocks: CachedManifestBlock[]
  bytes: number
}

interface CachedRowsDigest {
  rowsHash: string
  hasInlineImages: boolean
}

const cachedRowsDigests = new WeakMap<readonly SessionLoadMessage[], CachedRowsDigest>()

export interface RowsDigest {
  rowsHash: string
  bytes: number
  hasInlineImages: boolean
}

export function computeRowsDigest(messages: readonly SessionLoadMessage[]): RowsDigest {
  const hash = createHash('sha256')
  let bytes = 64
  let hasInlineImages = false
  for (const row of messages) {
    const serialized = JSON.stringify(row)
    bytes += Buffer.byteLength(serialized)
    if (row.imageAttachments?.length) hasInlineImages = true
    hash.update('\n').update(serialized)
  }
  return { rowsHash: hash.digest('hex'), bytes, hasInlineImages }
}

export function noteCachedRowsDigest(messages: readonly SessionLoadMessage[], rowsHash: string, hasInlineImages: boolean): void {
  cachedRowsDigests.set(messages, { rowsHash, hasInlineImages })
}

export function invalidateCachedRowsDigest(messages: readonly SessionLoadMessage[]): void {
  cachedRowsDigests.delete(messages)
}

export function amendCachedRowsDigest(messages: readonly SessionLoadMessage[], patch: string): void {
  const cached = cachedRowsDigests.get(messages)
  if (!cached) return
  const rowsHash = createHash('sha256').update(cached.rowsHash).update('\0').update(patch).digest('hex')
  cachedRowsDigests.set(messages, { rowsHash, hasInlineImages: cached.hasInlineImages })
}

export function copyCachedRowsDigest(from: readonly SessionLoadMessage[], to: readonly SessionLoadMessage[], patch?: string): void {
  const cached = cachedRowsDigests.get(from)
  if (!cached) return
  const rowsHash = patch === undefined
    ? cached.rowsHash
    : createHash('sha256').update(cached.rowsHash).update('\0').update(patch).digest('hex')
  cachedRowsDigests.set(to, { rowsHash, hasInlineImages: cached.hasInlineImages })
}

interface PreparedBlocks {
  result: SessionHistoryPage
  bytes: number
}

export function resumeHistoryPage(page: SessionHistoryPage, known: readonly string[]): PreparedBlocks {
  const held = new Set(known)
  const messages: SessionHistoryPage['messages'] = []
  const historyBlocks: HistoryBlock[] = []
  let bytes = 64 + page.messages.length * 192
  for (let start = 0; start < page.messages.length;) {
    let end = start + 1
    while (end < page.messages.length && end - start < 48 && !startsHistoryTurn(page.messages[end]!)) end++
    const block = page.messages.slice(start, end)
    const serialized = JSON.stringify(block)
    bytes += Buffer.byteLength(serialized)
    const hash = createHash('sha256').update(serialized).digest('hex')
    if (held.has(hash)) historyBlocks.push({ hash, count: block.length, reused: true })
    else {
      messages.push(...block)
      historyBlocks.push({ hash, count: block.length })
    }
    start = end
  }
  const historyRevision = createHash('sha256').update(JSON.stringify([
    page.before, page.turnDiffs, historyBlocks.map(({ hash, count }) => [hash, count]),
  ])).digest('hex')
  return { result: { ...page, messages, historyBlocks, historyRevision }, bytes }
}

export class HistoryPageManifests {
  private readonly pages = new Map<string, CachedManifestEntry>()
  private totalBytes = 0

  sourceKey(provider: string, sessionId: string, defersHtml: boolean, until: number, page: SessionHistoryPage, activity: readonly Activity[]): string | null {
    const cached = cachedRowsDigests.get(page.messages)
    const digest = cached ?? computeRowsDigest(page.messages)
    if (digest.hasInlineImages) return null
    return createHash('sha256')
      .update(JSON.stringify([provider, sessionId, defersHtml, until, page.before, page.turnDiffs, activity, digest.rowsHash]))
      .digest('hex')
  }

  resume(key: string, known: readonly string[], layoutRevision: number, workKeys?: string[]): SessionHistoryPage | null {
    const entry = this.pages.get(key)
    if (!entry || (entry.layoutRevision !== undefined && entry.layoutRevision !== layoutRevision)) return null
    this.pages.delete(key)
    this.pages.set(key, entry)
    if (workKeys) return entry.work ? selectWork(entry.work, workKeys, entry.before) : null
    const hashes = new Set(known)
    const messages: WireSessionLoadMessage[] = []
    const historyBlocks: HistoryBlock[] = []
    for (const block of entry.blocks) {
      if (hashes.has(block.hash)) {
        historyBlocks.push({ hash: block.hash, count: block.count, reused: true })
      } else {
        for (const row of block.rows) messages.push({ ...row })
        historyBlocks.push({ hash: block.hash, count: block.count })
      }
    }
    return {
      before: entry.before,
      historyRevision: entry.historyRevision,
      turnDiffs: entry.turnDiffs,
      messages,
      historyBlocks,
    }
  }

  remember(key: string, { result: page, bytes }: PreparedBlocks, rows: SessionHistoryPage['messages'], layoutRevision: number, work?: HistoryWorkIndex): void {
    bytes += work?.bytes ?? 0
    if (bytes > MAX_MANIFEST_ENTRY_BYTES) return
    if (!page.historyBlocks || page.historyBlocks.length > 128 || rows.some(row => row.agentConversationResults?.some(result => result.messageId))) return
    const blocks: CachedManifestBlock[] = []
    const hasLayout = rows.some(row => row.replyHtmlLayout?.length || row.artifactWorkRef?.contentVersion)
    let offset = 0
    for (const block of page.historyBlocks) {
      const slice = rows.slice(offset, offset + block.count)
      if (slice.length !== block.count) return
      offset += block.count
      blocks.push({ hash: block.hash, count: block.count, rows: slice.map(row => ({ ...row })) })
    }
    if (offset !== rows.length) return
    const previous = this.pages.get(key)
    if (previous) {
      this.totalBytes -= previous.bytes
      this.pages.delete(key)
    }
    this.pages.set(key, {
      layoutRevision: hasLayout ? layoutRevision : undefined,
      before: page.before,
      historyRevision: page.historyRevision,
      turnDiffs: page.turnDiffs,
      blocks,
      work,
      bytes,
    })
    this.totalBytes += bytes
    while (this.pages.size > MAX_MANIFEST_ENTRIES || this.totalBytes > MAX_MANIFEST_BYTES) {
      const oldest = this.pages.entries().next().value
      if (!oldest) break
      this.totalBytes -= oldest[1].bytes
      this.pages.delete(oldest[0])
    }
  }
}
