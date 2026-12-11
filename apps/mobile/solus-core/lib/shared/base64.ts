const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const CODES = new Uint8Array(128).fill(255)
for (let index = 0; index < ALPHABET.length; index++) CODES[ALPHABET.charCodeAt(index)] = index
CODES['='.charCodeAt(0)] = 0

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

export function encodeBase64(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input
  let result = ''
  let index = 0
  for (; index + 2 < bytes.length; index += 3) {
    const chunk = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!
    result += ALPHABET[chunk >> 18]! + ALPHABET[(chunk >> 12) & 63]! + ALPHABET[(chunk >> 6) & 63]! + ALPHABET[chunk & 63]!
  }
  const rest = bytes.length - index
  if (rest === 1) {
    const chunk = bytes[index]! << 16
    result += `${ALPHABET[chunk >> 18]!}${ALPHABET[(chunk >> 12) & 63]!}==`
  } else if (rest === 2) {
    const chunk = (bytes[index]! << 16) | (bytes[index + 1]! << 8)
    result += `${ALPHABET[chunk >> 18]!}${ALPHABET[(chunk >> 12) & 63]!}${ALPHABET[(chunk >> 6) & 63]!}=`
  }
  return result
}

export function decodeBase64(text: string): Uint8Array | null {
  const stripped = text.replace(/[\n\r]/g, '')
  const length = stripped.length
  if (length % 4 !== 0) return null
  const padding = stripped.indexOf('=')
  if (padding !== -1 && (padding < length - 2 || (padding === length - 2 && stripped[length - 1] !== '='))) {
    return null
  }
  const missing = stripped.endsWith('==') ? 2 : stripped.endsWith('=') ? 1 : 0
  const result = new Uint8Array((3 * length) / 4 - missing)
  for (let index = 0, out = 0; index < length; index += 4, out += 3) {
    let chunk = 0
    for (let offset = 0; offset < 4; offset++) {
      const code = stripped.charCodeAt(index + offset)
      const value = code < 128 ? CODES[code]! : 255
      if (value === 255) return null
      chunk = (chunk << 6) | value
    }
    result[out] = chunk >> 16
    if (out + 1 < result.length) result[out + 1] = (chunk >> 8) & 255
    if (out + 2 < result.length) result[out + 2] = chunk & 255
  }
  return result
}

export function decodeBase64String(text: string): string | null {
  const bytes = decodeBase64(text)
  return bytes === null ? null : decoder.decode(bytes)
}
