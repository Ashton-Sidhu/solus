import { toBase64Url } from './host-identity'

export function insightIdentity(hostId: string, traceId: string): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify([hostId, traceId])))
}
