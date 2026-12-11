import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import type { BrowserAuthorization, BrowserAuthorizer } from '@solus/client-core/oauth-session'
import { requestUrl } from '@solus/server/transport/request-url'


export const LOOPBACK_TIMEOUT_MS = 10 * 60_000

export interface LoopbackAuthorizerDeps {
  openExternal(url: string): Promise<void>
  timeoutMs?: number
}

const DONE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Signed in to Solus</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 15px/1.5 -apple-system, system-ui, sans-serif; background: light-dark(#fafafa, #111); color: light-dark(#111, #eee); }
  main { text-align: center; padding: 24px; }
  h1 { font-size: 18px; font-weight: 600; margin: 0 0 4px; }
  p { margin: 0; color: light-dark(#555, #aaa); }
</style></head>
<body><main><h1>You are signed in to Solus</h1><p>You can close this tab and go back to the app.</p></main></body></html>`

export function loopbackAuthorizer(deps: LoopbackAuthorizerDeps): BrowserAuthorizer {
  return {
    async start(): Promise<BrowserAuthorization> {
      const server = createServer()
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          server.off('error', reject)
          resolve()
        })
      })
      const { port } = server.address() as AddressInfo
      const redirectUri = `http://127.0.0.1:${port}/callback`
      let finish: (callback: URL | null) => void = () => {}
      const outcome = new Promise<URL | null>((resolve) => {
        let isDone = false
        const timer = setTimeout(() => finish(null), deps.timeoutMs ?? LOOPBACK_TIMEOUT_MS)
        finish = (callback) => {
          if (isDone) return
          isDone = true
          clearTimeout(timer)
          closeServer(server)
          resolve(callback)
        }
      })
      let expectedState: string | null = null
      server.on('request', (request: IncomingMessage, response: ServerResponse) => {
        const url = requestUrl(request, redirectUri)
        if (request.method !== 'GET' || url?.pathname !== '/callback' || !expectedState || url.searchParams.get('state') !== expectedState) {
          response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found')
          return
        }
        response.once('finish', () => finish(url))
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' }).end(DONE_PAGE)
      })
      return {
        redirectUri,
        async complete(authorizeUrl) {
          expectedState = authorizeUrl.searchParams.get('state')
          try {
            await deps.openExternal(authorizeUrl.toString())
          } catch {
            finish(null)
          }
          return outcome
        },
        cancel: () => finish(null),
      }
    },
  }
}

function closeServer(server: Server): void {
  server.close()
  server.closeAllConnections()
}
