import type { IncomingMessage } from 'node:http'

export function requestUrl(request: IncomingMessage, base: string): URL | null {
  return URL.parse(request.url ?? '/', base)
}
