import { open, type FileHandle } from 'node:fs/promises'
import { extname } from 'node:path'
import { wavBytes } from './wav'

export const MAX_AUDIO_INPUT_BYTES = 50 * 1024 * 1024
export const AUDIO_SUFFIX = /\.(wav|mp3|m4a|mp4|ogg|webm)$/i

async function read(file: FileHandle, position: number, length: number) {
  const bytes = Buffer.alloc(length)
  const result = await file.read(bytes, 0, length, position)
  return bytes.subarray(0, result.bytesRead)
}

async function isMp3(file: FileHandle, size: number) {
  let header = await read(file, 0, 10)
  let start = 0
  if (header.toString('ascii', 0, 3) === 'ID3') {
    if (header.length < 10 || header.subarray(6).some(byte => byte >= 128)) return false
    start = 10 + header.subarray(6).reduce((value, byte) => value * 128 + byte, 0)
    if (header[3] === 4 && (header[5]! & 16)) start += 10
    if (start >= size) return false
    header = await read(file, start, 4)
  }
  const bits = header.readUInt32BE()
  const version = (bits >>> 19) & 3
  if ((bits >>> 21) !== 2047 || version === 1 || ((bits >>> 17) & 3) !== 1) return false
  const rates = version === 3
    ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  const bitrate = rates[(bits >>> 12) & 15]
  const rate = [44100, 48000, 32000][(bits >>> 10) & 3]
  if (!bitrate || !rate) return false
  const length = Math.floor((version === 0 ? 288000 : 144000) * bitrate / rate) + ((bits >>> 9) & 1)
  return start + length <= size
}

function isOgg(bytes: Buffer) {
  if (bytes.toString('latin1', 0, 6) !== 'OggS\x00\x02' || !bytes[26] || bytes[27]! < 8) return false
  const packet = 27 + bytes[26]
  const next = bytes.subarray(27, packet).reduce((end, size) => end + size, packet)
  if (next + 27 > bytes.length || bytes.toString('latin1', next, next + 6) !== 'OggS\x00\x00') return false
  const codec = bytes.toString('latin1', packet, packet + 8)
  return ['OpusHead', '\x01vorbis', '\x7fFLAC', 'Speex   '].some(tag => codec.startsWith(tag))
}

const childBox = new Map([['root', 'moov'], ['moov', 'trak'], ['trak', 'mdia']])

async function isAudioMp4(file: FileHandle, size: number) {
  let remaining = 128
  let tracks = 0
  let handlers = 0
  let media = false
  async function boxes(start: number, end: number, parent: string): Promise<boolean> {
    for (let at = start; at < end;) {
      if (--remaining < 0 || end - at < 8) return false
      const header = await read(file, at, 28)
      const type = header.toString('latin1', 4, 8)
      const length = header.readUInt32BE()
      const width = length === 1 ? 16 : 8
      const size = length === 1 ? Number(header.readBigUInt64BE(8)) : length || end - at
      if (size < width || size > end - at) return false
      if (parent === 'root' && type === 'mdat' && size > width) media = true
      if (parent === 'mdia' && type === 'hdlr') {
        if (size < width + 12 || header.toString('latin1', width + 8, width + 12) !== 'soun') return false
        handlers++
      }
      if (childBox.get(parent) === type) {
        if (type === 'trak') tracks++
        if (!await boxes(at + width, at + size, type)) return false
      }
      at += size
    }
    return true
  }
  if ((await read(file, 4, 4)).toString('latin1') !== 'ftyp') return false
  return await boxes(0, size, 'root') && media && tracks > 0 && handlers === tracks
}

function element(bytes: Buffer, at: number) {
  const width = Math.clz32(bytes[at] ?? 0) - 23
  const offset = at + width
  const length = Math.clz32(bytes[offset] ?? 0) - 23
  const start = offset + length
  if (width > 4 || length > 8 || start > bytes.length) return
  let size = bytes[offset]! & (255 >>> length)
  for (let i = offset + 1; i < start; i++) size = size * 256 + bytes[i]!
  const end = size === 2 ** (7 * length) - 1 ? Infinity : start + size
  return { id: bytes.readUIntBE(at, width), start, end }
}

function isAudioWebm(bytes: Buffer, size: number) {
  const header = element(bytes, 0)
  if (header?.id !== 0x1a45dfa3 || header.end > bytes.length || !bytes.subarray(header.start, header.end).includes('webm')) return false
  const segment = element(bytes, header.end)
  if (segment?.id !== 0x18538067 || (segment.end !== Infinity && segment.end > size)) return false
  for (let at = segment.start; at < segment.end;) {
    const group = element(bytes, at)
    if (!group || group.end > bytes.length || group.end > segment.end) return false
    at = group.end
    if (group.id !== 0x1654ae6b) continue
    return audioTracks(bytes, group.start, group.end)
  }
  return false
}

function audioTracks(bytes: Buffer, start: number, end: number) {
  let audio = false
  for (let pos = start; pos < end;) {
    const track = element(bytes, pos)
    if (!track || track.end > end) return false
    pos = track.end
    if (track.id !== 0xae) continue
    let sound = false
    for (let field = track.start; field < track.end;) {
      const item = element(bytes, field)
      if (!item || item.end > track.end) return false
      field = item.end
      if (item.id !== 0x83) continue
      const width = item.end - item.start
      if (width < 1 || width > 4 || bytes.readUIntBE(item.start, width) !== 2) return false
      sound = true
    }
    if (!sound) return false
    audio = true
  }
  return audio
}

export async function inspectAudio(path: string, inlineMp4Budget = 0): Promise<{ bytes: number; url?: string } | null> {
  const extension = extname(path).toLowerCase()
  if (/^\.wave?$/.test(extension)) {
    const bytes = await wavBytes(path)
    return bytes ? { bytes } : null
  }
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size < 12) return null
    const bytes = stat.size
    switch (extension) {
      case '.mp3': return await isMp3(file, bytes) ? { bytes } : null
      case '.m4a':
      case '.m4b':
      case '.m4r':
      case '.mp4': {
        if (!await isAudioMp4(file, bytes)) return null
        if (extension !== '.mp4' || bytes > inlineMp4Budget) return { bytes }
        const data = await read(file, 0, bytes)
        return data.length === bytes ? { bytes, url: `data:audio/mp4;base64,${data.toString('base64')}` } : null
      }
      case '.ogg': return isOgg(await read(file, 0, 65536)) ? { bytes } : null
      case '.webm': return isAudioWebm(await read(file, 0, 65536), bytes) ? { bytes } : null
      default: return null
    }
  } finally {
    await file.close()
  }
}
