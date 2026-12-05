import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'


const VERSION = 'v1'
export const MANAGEMENT_SIGNATURE_WINDOW_MS = 5 * 60_000

export interface SignedRequest {
  method: string
  path: string
  body: Buffer | string
}

export function newAppKey(): string {
  return `sak_${randomBytes(32).toString('base64url')}`
}

function mac(key: string, seconds: number, request: SignedRequest): Buffer {
  const bodyHash = createHash('sha256').update(request.body).digest('hex')
  return createHmac('sha256', key).update(`${seconds}\n${request.method.toUpperCase()}\n${request.path}\n${bodyHash}`).digest()
}

export function signManagementRequest(key: string, request: SignedRequest, now = Date.now()): string {
  const seconds = Math.floor(now / 1000)
  return `${VERSION},${seconds},${mac(key, seconds, request).toString('hex')}`
}

export function verifyManagementRequest(key: string, request: SignedRequest, header: string | undefined, now = Date.now()): boolean {
  const match = /^v1,(\d{1,12}),([a-f0-9]{64})$/.exec(header ?? '')
  if (!match) return false
  const seconds = Number(match[1])
  if (Math.abs(now - seconds * 1000) > MANAGEMENT_SIGNATURE_WINDOW_MS) return false
  return timingSafeEqual(mac(key, seconds, request), Buffer.from(match[2]!, 'hex'))
}
