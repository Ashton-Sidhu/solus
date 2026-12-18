const DEFAULT_TIMEOUT_MS = 15_000

export type HttpResult =
  | { kind: 'response'; response: Response }
  | { kind: 'signed-out' }
  | { kind: 'unreachable'; error: Error }

export type HttpTokenSource = (options: { refused?: string }) => Promise<string | null>

export interface HttpClientOptions {
  baseUrl: string
  token?: HttpTokenSource
  timeoutMs?: number
  headers?: () => HeadersInit
  redirect?: RequestRedirect
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
}

export interface HttpRequest {
  method?: string
  body?: unknown
  headers?: HeadersInit
  signal?: AbortSignal
  timeoutMs?: number
  isStream?: boolean
}

export interface HttpClient {
  request(path: string, init?: HttpRequest): Promise<HttpResult>
}

function startLimit(timeoutMs: number) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('The request took too long to start.', 'TimeoutError')), timeoutMs)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

export function httpClient(options: HttpClientOptions): HttpClient {
  const fetchImpl = options.fetch ?? fetch

  const send = async (url: string, init: HttpRequest, token: string | null): Promise<HttpResult> => {
    const headers = new Headers(options.headers?.())
    new Headers(init.headers).forEach((value, name) => headers.set(name, value))
    if (!headers.has('accept')) headers.set('accept', 'application/json')
    if (token) headers.set('authorization', `Bearer ${token}`)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    const timeoutMs = init.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const start = init.isStream ? startLimit(timeoutMs) : null
    const timeout = start?.signal ?? AbortSignal.timeout(timeoutMs)
    const request: RequestInit = {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'omit',
      cache: 'no-store',
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    }
    if (options.redirect) request.redirect = options.redirect
    try {
      return { kind: 'response', response: await fetchImpl(url, request) }
    } catch (error) {
      return { kind: 'unreachable', error: error instanceof Error ? error : new Error(String(error)) }
    } finally {
      start?.clear()
    }
  }

  return {
    async request(path, init = {}) {
      const url = `${options.baseUrl.replace(/\/+$/, '')}${path}`
      if (!options.token) return send(url, init, null)
      const token = await options.token({})
      if (!token) return { kind: 'signed-out' }
      const first = await send(url, init, token)
      if (first.kind !== 'response' || first.response.status !== 401) return first
      const fresh = await options.token({ refused: token })
      if (!fresh || fresh === token) return first
      await first.response.body?.cancel().catch(() => undefined)
      return send(url, init, fresh)
    },
  }
}
