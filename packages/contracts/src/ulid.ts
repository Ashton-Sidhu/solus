
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const MAX_TIMESTAMP = 0xffffffffffff
const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/

function encode(value: bigint, length: number): string {
  let encoded = ''
  for (let index = 0; index < length; index++) {
    encoded = CROCKFORD[Number(value & 31n)] + encoded
    value >>= 5n
  }
  return encoded
}

export function ulid(timestamp = Date.now()): string {
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > MAX_TIMESTAMP) {
    throw new RangeError('ULID timestamp must be an integer between 0 and 281474976710655.')
  }

  const random = crypto.getRandomValues(new Uint8Array(10))
  let randomness = 0n
  for (const byte of random) randomness = (randomness << 8n) | BigInt(byte)

  return encode(BigInt(timestamp), 10) + encode(randomness, 16)
}

export function isUlid(value: string): boolean {
  return ULID_PATTERN.test(value)
}
