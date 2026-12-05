interface GetRequest {
  readonly status: number
  readonly responseText: string
  addEventListener(type: 'load' | 'error' | 'timeout', listener: () => void): void
  open(method: string, url: string): void
  send(): void
  abort(): void
}

export function nativeGet(
  input: string | URL | Request,
  init?: RequestInit,
  createRequest: () => GetRequest = () => new XMLHttpRequest(),
): Promise<Response> {
  const signal = init?.signal
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const request = createRequest()
    const abort = () => {
      request.abort()
      reject(signal?.reason)
    }
    const settle = () => signal?.removeEventListener('abort', abort)
    request.addEventListener('load', () => {
      settle()
      if (request.status === 0) reject(new TypeError(request.responseText || 'Network request failed'))
      else resolve(new Response(request.responseText, { status: request.status }))
    })
    request.addEventListener('error', () => {
      settle()
      reject(new TypeError(request.responseText || 'Network request failed'))
    })
    request.addEventListener('timeout', () => {
      settle()
      const timeout = new Error('The request timed out')
      timeout.name = 'TimeoutError'
      reject(timeout)
    })
    signal?.addEventListener('abort', abort, { once: true })
    request.open('GET', input instanceof Request ? input.url : String(input))
    request.send()
  })
}
