import type { FileHandle } from 'fs/promises'

const MAX_TOP_LEVEL_BOXES = 32
const MAX_INDEX_BYTES = 16 * 1024 * 1024
const MAX_UINT32 = 0xffffffff
const INDEX_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl'])
// Each of these holds, or can hide, file offsets that this rewrite does not move.
const UNSUPPORTED_BOXES = new Set(['cmov', 'mvex', 'saio', 'iloc'])

interface Box { type: string; start: number; end: number; headerSize: number }

/** The file's bytes with its index (`moov`) moved in front of the media data. The size does not change. */
export interface FastStartLayout {
  index: Buffer
  mediaStart: number
  indexStart: number
}

function boxAt(header: Buffer, start: number, limit: number): Box | null {
  if (header.length < 8) return null
  let size = header.readUInt32BE(0)
  let headerSize = 8
  if (size === 1) {
    if (header.length < 16) return null
    size = Number(header.readBigUInt64BE(8))
    headerSize = 16
  } else if (size === 0) size = limit - start
  const end = start + size
  if (size < headerSize || !Number.isSafeInteger(end) || end > limit) return null
  return { type: header.toString('latin1', 4, 8), start, end, headerSize }
}

async function readAt(file: FileHandle, start: number, length: number): Promise<Buffer> {
  const bytes = Buffer.alloc(length)
  const { bytesRead } = await file.read(bytes, 0, length, start)
  return bytes.subarray(0, bytesRead)
}

function moveOffsets(index: Buffer, start: number, end: number, media: { start: number; end: number }): boolean {
  for (let at = start; at < end;) {
    const box = boxAt(index.subarray(at, Math.min(at + 16, end)), at, end)
    if (!box || UNSUPPORTED_BOXES.has(box.type)) return false
    const body = at + box.headerSize
    if (INDEX_CONTAINERS.has(box.type)) {
      if (!moveOffsets(index, body, box.end, media)) return false
    } else if (box.type === 'stco' || box.type === 'co64') {
      const width = box.type === 'stco' ? 4 : 8
      if (body + 8 > box.end) return false
      const entries = body + 8
      const count = index.readUInt32BE(body + 4)
      if (entries + count * width > box.end) return false
      for (let entry = entries; entry < entries + count * width; entry += width) {
        const offset = width === 4 ? index.readUInt32BE(entry) : Number(index.readBigUInt64BE(entry))
        if (offset < media.start || offset >= media.end) continue
        const moved = offset + index.length
        if (width === 8) index.writeBigUInt64BE(BigInt(moved), entry)
        else if (moved > MAX_UINT32) return false
        else index.writeUInt32BE(moved, entry)
      }
    }
    at = box.end
  }
  return true
}

/**
 * A recorder writes an MP4's index last, so a player reads megabytes, then seeks to the end and back,
 * before it can draw a frame. Null means the file must be served as it is.
 */
export async function fastStartLayout(file: FileHandle, size: number): Promise<FastStartLayout | null> {
  let mediaStart: number | null = null
  let at = 0
  for (let count = 0; at < size && count < MAX_TOP_LEVEL_BOXES; count++) {
    const box = boxAt(await readAt(file, at, 16), at, size)
    if (!box || box.type === 'moof') return null
    if (box.type === 'mdat') mediaStart ??= box.start
    if (box.type === 'moov') {
      const length = box.end - box.start
      if (mediaStart === null || length > MAX_INDEX_BYTES) return null
      const index = await readAt(file, box.start, length)
      if (index.length !== length) return null
      return moveOffsets(index, 0, length, { start: mediaStart, end: box.start })
        ? { index, mediaStart, indexStart: box.start }
        : null
    }
    at = box.end
  }
  return null
}

/** Reads bytes `start` to `end`, inclusive, of the moved layout. */
export async function* readFastStart(file: FileHandle, layout: FastStartLayout, start: number, end: number): AsyncGenerator<Buffer> {
  const { index, mediaStart, indexStart } = layout
  const indexEnd = mediaStart + index.length
  const movedEnd = indexStart + index.length
  const fromFile = (from: number, to: number, shift: number) => {
    const first = Math.max(start, from)
    const last = Math.min(end, to - 1)
    return first > last ? [] : file.createReadStream({ start: first - shift, end: last - shift, autoClose: false })
  }
  yield* fromFile(0, mediaStart, 0)
  if (start < indexEnd && end >= mediaStart) {
    yield index.subarray(Math.max(0, start - mediaStart), Math.min(index.length, end + 1 - mediaStart))
  }
  yield* fromFile(indexEnd, movedEnd, index.length)
  yield* fromFile(movedEnd, Infinity, 0)
}
