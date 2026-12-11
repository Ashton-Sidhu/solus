const encoder = new TextEncoder()

const MD5_K = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]

const MD5_SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]

function paddedWords(text: string, littleEndian: boolean): Uint32Array {
  const bytes = encoder.encode(text)
  const length = (((bytes.length + 8) >> 6) + 1) << 6
  const padded = new Uint8Array(length)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  const low = (bytes.length * 8) >>> 0
  const high = Math.floor(bytes.length / 0x20000000)
  if (littleEndian) {
    view.setUint32(length - 8, low, true)
    view.setUint32(length - 4, high, true)
  } else {
    view.setUint32(length - 8, high)
    view.setUint32(length - 4, low)
  }
  const words = new Uint32Array(length / 4)
  for (let index = 0; index < words.length; index += 1) {
    words[index] = view.getUint32(index * 4, littleEndian)
  }
  return words
}

function hex(words: ReadonlyArray<number>, littleEndian: boolean): string {
  let out = ''
  for (const word of words) {
    for (let byte = 0; byte < 4; byte += 1) {
      const shift = littleEndian ? byte * 8 : 24 - byte * 8
      out += ((word >>> shift) & 0xff).toString(16).padStart(2, '0')
    }
  }
  return out
}

const rotl = (value: number, count: number) => (value << count) | (value >>> (32 - count))

const rotr = (value: number, count: number) => (value >>> count) | (value << (32 - count))

export function md5Hex(text: string): string {
  const words = paddedWords(text, true)
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]
  for (let offset = 0; offset < words.length; offset += 16) {
    let [a, b, c, d] = state as [number, number, number, number]
    for (let round = 0; round < 64; round += 1) {
      const stage = round >> 4
      const mix =
        stage === 0 ? (b & c) | (~b & d) : stage === 1 ? (d & b) | (~d & c) : stage === 2 ? b ^ c ^ d : c ^ (b | ~d)
      const index =
        stage === 0 ? round : stage === 1 ? (5 * round + 1) & 15 : stage === 2 ? (3 * round + 5) & 15 : (7 * round) & 15
      const sum = (a + mix + MD5_K[round]! + words[offset + index]!) | 0
      a = d
      d = c
      c = b
      b = (b + rotl(sum, MD5_SHIFTS[(stage << 2) | (round & 3)]!)) | 0
    }
    state[0] = (state[0]! + a) | 0
    state[1] = (state[1]! + b) | 0
    state[2] = (state[2]! + c) | 0
    state[3] = (state[3]! + d) | 0
  }
  return hex(state, true)
}

export function sha1Hex(text: string): string {
  const words = paddedWords(text, false)
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  const schedule = new Int32Array(80)
  for (let offset = 0; offset < words.length; offset += 16) {
    for (let index = 0; index < 80; index += 1) {
      schedule[index] =
        index < 16
          ? words[offset + index]!
          : rotl(schedule[index - 3]! ^ schedule[index - 8]! ^ schedule[index - 14]! ^ schedule[index - 16]!, 1)
    }
    let [a, b, c, d, e] = state as [number, number, number, number, number]
    for (let index = 0; index < 80; index += 1) {
      const stage = Math.floor(index / 20)
      const mix = stage === 0 ? (b & c) | (~b & d) : stage === 2 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d
      const constant = [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6][stage]!
      const next = (rotl(a, 5) + mix + e + constant + schedule[index]!) | 0
      e = d
      d = c
      c = rotl(b, 30)
      b = a
      a = next
    }
    state[0] = (state[0]! + a) | 0
    state[1] = (state[1]! + b) | 0
    state[2] = (state[2]! + c) | 0
    state[3] = (state[3]! + d) | 0
    state[4] = (state[4]! + e) | 0
  }
  return hex(state, false)
}

export function sha256Hex(text: string): string {
  const words = paddedWords(text, false)
  const state = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]
  const schedule = new Int32Array(64)
  for (let offset = 0; offset < words.length; offset += 16) {
    for (let index = 0; index < 64; index += 1) {
      if (index < 16) {
        schedule[index] = words[offset + index]!
        continue
      }
      const early = schedule[index - 15]!
      const late = schedule[index - 2]!
      const s0 = rotr(early, 7) ^ rotr(early, 18) ^ (early >>> 3)
      const s1 = rotr(late, 17) ^ rotr(late, 19) ^ (late >>> 10)
      schedule[index] = (schedule[index - 16]! + s0 + schedule[index - 7]! + s1) | 0
    }
    let [a, b, c, d, e, f, g, h] = state as [number, number, number, number, number, number, number, number]
    for (let index = 0; index < 64; index += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const choice = (e & f) ^ (~e & g)
      const first = (h + s1 + choice + SHA256_K[index]! + schedule[index]!) | 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const majority = (a & b) ^ (a & c) ^ (b & c)
      const second = (s0 + majority) | 0
      h = g
      g = f
      f = e
      e = (d + first) | 0
      d = c
      c = b
      b = a
      a = (first + second) | 0
    }
    state[0] = (state[0]! + a) | 0
    state[1] = (state[1]! + b) | 0
    state[2] = (state[2]! + c) | 0
    state[3] = (state[3]! + d) | 0
    state[4] = (state[4]! + e) | 0
    state[5] = (state[5]! + f) | 0
    state[6] = (state[6]! + g) | 0
    state[7] = (state[7]! + h) | 0
  }
  return hex(state, false)
}
