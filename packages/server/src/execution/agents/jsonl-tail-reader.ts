import { createHash } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'
import { z } from 'zod'
import { HISTORY_PAGE_BYTES } from '@solus/contracts/session-history'

export const JSONL_TAIL_FIRST_BLOCK_BYTES = 64 * 1024
export const JSONL_TAIL_MAX_BLOCK_BYTES = 2 * 1024 * 1024

export const jsonlAnchorCursorSchema = z.object({
  offset: z.number().int().nonnegative(),
  inode: z.string(),
  anchorBytes: z.number().int().positive(),
  anchorHash: z.string(),
})
export type JsonlAnchorCursor = z.infer<typeof jsonlAnchorCursorSchema>

export interface JsonlTailLine {
  offset: number
  bytes: Buffer
}

export async function verifyJsonlAnchor(
  file: FileHandle,
  cursor: JsonlAnchorCursor,
  inode: string,
  size: number,
): Promise<Buffer> {
  const changed = () => new Error('Session history changed. Reopen the session to load earlier messages.')
  if (cursor.inode !== inode || cursor.offset + cursor.anchorBytes > size) throw changed()
  const anchor = Buffer.allocUnsafe(cursor.anchorBytes)
  const { bytesRead } = await file.read(anchor, 0, anchor.length, cursor.offset)
  if (bytesRead !== anchor.length) throw changed()
  if (createHash('sha256').update(anchor).digest('hex') !== cursor.anchorHash) throw changed()
  return anchor
}

export function buildJsonlAnchor(offset: number, inode: string, line: Buffer): JsonlAnchorCursor {
  return {
    offset,
    inode,
    anchorBytes: line.length,
    anchorHash: createHash('sha256').update(line).digest('hex'),
  }
}

export async function readJsonlTailLines(
  file: FileHandle,
  startOffset: number,
  onLine: (line: JsonlTailLine) => boolean,
): Promise<void> {
  let position = startOffset
  let blockBytes = JSONL_TAIL_FIRST_BLOCK_BYTES
  let fragments: Buffer[] = []

  while (position > 0) {
    const start = Math.max(0, position - blockBytes)
    blockBytes = Math.min(JSONL_TAIL_MAX_BLOCK_BYTES, blockBytes * 2)
    const block = Buffer.allocUnsafe(position - start)
    const { bytesRead } = await file.read(block, 0, block.length, start)
    if (bytesRead !== block.length) throw new Error('Session history changed during loading.')

    let end = block.length
    while (end > 0) {
      const index = block.lastIndexOf(0x0a, end - 1)
      if (index < 0) break
      const head = block.subarray(index + 1, end)
      const line = fragments.length > 0 ? Buffer.concat([head, ...fragments.reverse()]) : head
      fragments = []
      end = index
      if (line.length > 0 && onLine({ offset: start + index + 1, bytes: line })) return
    }
    if (end > 0) fragments.push(block.subarray(0, end))
    position = start
  }

  if (fragments.length > 0) {
    const first = fragments.length === 1 ? fragments[0]! : Buffer.concat(fragments.reverse())
    if (first.length > 0) onLine({ offset: 0, bytes: first })
  }
}

const JSONL_SCAN_CHUNK_BYTES = 256 * 1024

/** Reads forward from a line start. Only the last line can be unterminated: its writer may still be appending. */
export async function* readJsonlLines(
  filePath: string,
  startOffset: number,
  end: number,
): AsyncGenerator<JsonlTailLine & { isTerminated: boolean }> {
  let file: FileHandle
  try {
    file = await open(filePath, 'r')
  } catch {
    return
  }
  try {
    let position = startOffset
    let offset = startOffset
    let pending: Buffer[] = []
    while (position < end) {
      const buffer = Buffer.allocUnsafe(Math.min(JSONL_SCAN_CHUNK_BYTES, end - position))
      const { bytesRead } = await file.read(buffer, 0, buffer.length, position)
      if (bytesRead === 0) break
      const chunk = buffer.subarray(0, bytesRead)
      let lineStart = 0
      for (let newline = chunk.indexOf(0x0a); newline !== -1; newline = chunk.indexOf(0x0a, lineStart)) {
        const segment = chunk.subarray(lineStart, newline)
        const bytes = pending.length ? Buffer.concat([...pending, segment]) : segment
        pending = []
        yield { offset, bytes, isTerminated: true }
        lineStart = newline + 1
        offset = position + lineStart
      }
      if (lineStart < chunk.length) pending.push(Buffer.from(chunk.subarray(lineStart)))
      position += bytesRead
    }
    if (pending.length) yield { offset, bytes: Buffer.concat(pending), isTerminated: false }
  } catch {
  } finally {
    await file.close()
  }
}

export class LazyPageByteBudget<T> {
  private approxBytes = 0
  private exactBytes = 0
  private exact = false
  private readonly items: T[] = []

  constructor(private readonly estimate: (item: T) => number) {}

  add(item: T): number {
    if (this.exact) {
      this.exactBytes += Buffer.byteLength(JSON.stringify(item))
      return this.exactBytes
    }
    this.items.push(item)
    this.approxBytes += this.estimate(item)
    if (this.approxBytes < HISTORY_PAGE_BYTES) return 0
    this.exact = true
    for (const existing of this.items) {
      this.exactBytes += Buffer.byteLength(JSON.stringify(existing))
    }
    this.items.length = 0
    return this.exactBytes
  }
}
