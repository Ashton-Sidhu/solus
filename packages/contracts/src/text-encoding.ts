export const TEXT_SAMPLE_BYTES = 512

export type TextEncodingGuess = 'utf-8' | 'utf-16le' | 'utf-16be' | 'binary'

function isControlByte(byte: number): boolean {
  return (byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13) || byte === 127
}

export function textEncodingOf(bytes: Uint8Array): TextEncodingGuess {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  const sample = bytes.subarray(0, TEXT_SAMPLE_BYTES)
  if (sample.includes(0)) {
    const high = sample[0] === 0 ? 0 : 1
    if (
      sample.length >= 4 &&
      sample.length % 2 === 0 &&
      sample.every((byte, index) => (index % 2 === high ? byte === 0 : !isControlByte(byte)))
    )
      return high === 0 ? 'utf-16be' : 'utf-16le'
    return 'binary'
  }
  let controls = 0
  for (let index = 0; index < sample.length; index++) {
    const byte = sample[index]!
    if (byte === 0x1b && (sample[index + 1] === 0x5b || sample[index + 1] === 0x5d)) continue
    if (isControlByte(byte)) controls++
  }
  return controls * 10 > sample.length ? 'binary' : 'utf-8'
}
