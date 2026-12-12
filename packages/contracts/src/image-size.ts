export interface ImagePixelSize {
  width: number
  height: number
}

const DATA_URL_HEAD_CHARS = 256 * 1024

export function imagePixelSize(bytes: Uint8Array): ImagePixelSize | null {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (ascii(bytes, 1, 4) === 'PNG' && ascii(bytes, 12, 16) === 'IHDR') return sized(view.getUint32(16), view.getUint32(20))
    if (ascii(bytes, 0, 3) === 'GIF') return sized(view.getUint16(6, true), view.getUint16(8, true))
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return webpPixelSize(bytes, view)
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegPixelSize(bytes, view)
  } catch {}
  return null
}

export function dataUrlPixelSize(dataUrl: string): ImagePixelSize | null {
  const comma = dataUrl.indexOf(',')
  if (comma < 0 || !/;base64$/i.test(dataUrl.slice(0, comma))) return null
  const start = comma + 1
  const size = base64ImageSize(dataUrl.slice(start, start + 64))
  if (size || dataUrl.length <= start + 64) return size
  return base64ImageSize(dataUrl.slice(start, start + DATA_URL_HEAD_CHARS))
}

function base64ImageSize(head: string): ImagePixelSize | null {
  try {
    const binary = atob(head.slice(0, head.length - (head.length % 4)))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
    return imagePixelSize(bytes)
  } catch {
    return null
  }
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end))
}

function sized(width: number, height: number): ImagePixelSize | null {
  return width > 0 && height > 0 ? { width, height } : null
}

function uint24(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16)
}

function webpPixelSize(bytes: Uint8Array, view: DataView): ImagePixelSize | null {
  const chunk = ascii(bytes, 12, 16)
  if (chunk === 'VP8X') return sized(uint24(bytes, 24) + 1, uint24(bytes, 27) + 1)
  if (chunk === 'VP8 ') return sized(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff)
  if (chunk === 'VP8L') {
    const bits = view.getUint32(21, true)
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
  }
  return null
}

function jpegPixelSize(bytes: Uint8Array, view: DataView): ImagePixelSize | null {
  let offset = 2
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null
    const marker = bytes[offset + 1]!
    if (marker === 0xff) {
      offset++
      continue
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return sized(view.getUint16(offset + 7), view.getUint16(offset + 5))
    }
    offset += 2 + view.getUint16(offset + 2)
  }
  return null
}
