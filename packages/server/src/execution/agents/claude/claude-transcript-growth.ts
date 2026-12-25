import { open } from 'node:fs/promises'
import type { SessionLoadMessage } from '@solus/contracts/session-history'
import type { TranscriptGrowth, TranscriptMark } from '../agent-backend'
import { buildJsonlAnchor, verifyJsonlAnchor } from '../jsonl-tail-reader'
import { claudeHistoryRows } from './claude-session-helpers'

const BLOCK_BYTES = 64 * 1024

export async function readClaudeTranscriptGrowth(path: string, since: TranscriptMark | null): Promise<TranscriptGrowth | null> {
  const file = await open(path, 'r')
  try {
    const { size, ino } = await file.stat()
    const inode = String(ino)
    if (since) {
      if (since.path !== path) return null
      // The CLI also deletes lines in place, which moves every later line.
      const isUnmoved = await verifyJsonlAnchor(file, since.lastLine, inode, size).then(() => true, () => false)
      if (!isUnmoved) return null
    }

    const messages: SessionLoadMessage[] = []
    let position = since ? since.lastLine.offset + since.lastLine.anchorBytes : 0
    let lineStart = position
    let lastLine = since?.lastLine ?? null
    let fragments: Buffer[] = []
    while (position < size) {
      const block = Buffer.allocUnsafe(Math.min(BLOCK_BYTES, size - position))
      const { bytesRead } = await file.read(block, 0, block.length, position)
      if (bytesRead !== block.length) throw new Error('Session history changed during loading.')
      position += bytesRead
      let start = 0
      let line: Buffer | null = null
      for (let end = block.indexOf(0x0a) + 1; end > 0; end = block.indexOf(0x0a, start) + 1) {
        lineStart += line?.length ?? 0
        line = fragments.length ? Buffer.concat([...fragments, block.subarray(0, end)]) : block.subarray(start, end)
        fragments = []
        start = end
        for (const row of claudeHistoryRows(line.toString('utf8'))) messages.push(row)
      }
      if (line) {
        lastLine = buildJsonlAnchor(lineStart, inode, line)
        lineStart += line.length
      }
      if (start < block.length) fragments.push(block.subarray(start))
    }

    const unfinished = fragments.length ? claudeHistoryRows(Buffer.concat(fragments).toString('utf8')) : []
    messages.push(...unfinished)
    return { messages, mark: lastLine && !unfinished.length ? { path, lastLine } : null }
  } finally {
    await file.close()
  }
}
