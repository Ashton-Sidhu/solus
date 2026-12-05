
const DEFAULT_TIMEOUT_MS = 15_000

export type HttpResult =
  | { kind: 'response'; response: Response }
  | { kind: 'signed-out' }
  | { kind: 'unreachable' }

export type HttpTokenSource = (options: { refused?: string }) => Promise<string | null>

export interface HttpClientOptions {
  baseUrl: string
  token?: HttpTokenSource
  timeoutMs?: number
  fetch?: typeof fetch
}

export interface HttpRequest {
  method?: string
  body?: unknown
  headers?: HeadersInit
  signal?: AbortSignal
}

export interface HttpClient {
  request(path: string, init?: HttpRequest): Promise<HttpResult>
}

export function sentOf(result: HttpResult): Response | null | 'signed-out' {
  if (result.kind === 'response') return result.response
  return result.kind === 'signed-out' ? 'signed-out' : null
}

export function httpClient(options: HttpClientOptions): HttpClient {
  const fetchImpl = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  const send = async (url: string, init: HttpRequest, token: string | null): Promise<Response | null> => {
    const headers = new Headers(init.headers)
    if (!headers.has('accept')) headers.set('accept', 'application/json')
    if (token) headers.set('authorization', `Bearer ${token}`)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    const timeout = AbortSignal.timeout(timeoutMs)
    try {
      return await fetchImpl(url, {
        method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        credentials: 'omit',
        cache: 'no-store',
        signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      })
    } catch {
      return null
    }
  }

  return {
    async request(path, init = {}) {
      const url = `${options.baseUrl.replace(/\/+$/, '')}${path}`
      if (!options.token) {
        const response = await send(url, init, null)
        return response ? { kind: 'response', response } : { kind: 'unreachable' }
      }
      const token = await options.token({})
      if (!token) return { kind: 'signed-out' }
      const first = await send(url, init, token)
      if (!first) return { kind: 'unreachable' }
      if (first.status !== 401) return { kind: 'response', response: first }
      const fresh = await options.token({ refused: token })
      if (!fresh || fresh === token) return { kind: 'response', response: first }
      await first.body?.cancel().catch(() => undefined)
      const second = await send(url, init, fresh)
      return second ? { kind: 'response', response: second } : { kind: 'unreachable' }
    },
  }
}
