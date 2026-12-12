import { open } from 'node:fs/promises'

export const MAX_WAV_INPUT_BYTES = 50 * 1024 * 1024

function wavFrameBytes(header: Buffer): number {
  const format = header.readUInt16LE(8)
  const channels = header.readUInt16LE(10)
  const sampleRate = header.readUInt32LE(12)
  const frameBytes = header.readUInt16LE(20)
  const bits = header.readUInt16LE(22)
  if (!format || !channels || !sampleRate || !frameBytes) return 0
  if (format === 1 || format === 3) {
    if (!bits || frameBytes !== channels * Math.ceil(bits / 8)) return 0
    if (header.readUInt32LE(16) !== sampleRate * frameBytes) return 0
  }
  return frameBytes
}

export async function wavBytes(path: string): Promise<number> {
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size <= 44) return 0
    const header = Buffer.alloc(24)
    if ((await file.read(header, 0, 12, 0)).bytesRead !== 12) return 0
    if (header.toString('latin1', 0, 4) !== 'RIFF' || header.toString('latin1', 8, 12) !== 'WAVE') return 0
    const length = header.readUInt32LE(4)
    const end = length === 0xffffffff ? stat.size : length + 8
    if (end > stat.size) return 0

    let frameBytes = 0
    let offset = 12
    for (let chunk = 0; chunk < 128 && offset + 8 <= end; chunk++) {
      const { bytesRead } = await file.read(header, 0, header.length, offset)
      if (bytesRead < 8) return 0
      const tag = header.toString('latin1', 0, 4)
      const size = header.readUInt32LE(4)
      offset += 8
      if (tag === 'data') {
        const bytes = size === 0xffffffff ? end - offset : size
        if (!frameBytes || !bytes || offset + bytes > end || bytes % frameBytes !== 0) return 0
        return stat.size
      }
      if (tag === 'fmt ') {
        if (size < 16 || bytesRead < 24) return 0
        frameBytes = wavFrameBytes(header)
      }
      offset += size + (size % 2)
    }
    return 0
  } finally {
    await file.close()
  }
}
