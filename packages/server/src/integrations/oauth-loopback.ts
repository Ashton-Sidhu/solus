import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { INTEGRATION_OAUTH_LOOPBACK_PATH, INTEGRATION_OAUTH_LOOPBACK_PORT } from '@solus/contracts/integrations/oauth-callback'
import { requestUrl } from '../transport/request-url'

export interface LoopbackCallbackPage {
  status: number
  html: string
}

export class IntegrationCallbackPortBusyError extends Error {
  constructor() {
    super(`Solus needs port ${INTEGRATION_OAUTH_LOOPBACK_PORT} to finish this sign-in, and another program uses it. Close that program and try again.`)
    this.name = 'IntegrationCallbackPortBusyError'
  }
}

export class LoopbackCallbackListener {
  private server: Server | null = null
  private opening: Promise<string> | null = null

  constructor(
    private readonly port: number,
    private readonly answer: (params: URLSearchParams) => Promise<LoopbackCallbackPage>,
  ) {}

  open(): Promise<string> {
    if (this.server) return Promise.resolve(redirectUriOf(this.server))
    this.opening ??= this.bind(this.port)
      .catch((error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' && this.port !== 0 ? this.bind(0) : Promise.reject(error)))
      .then((server) => {
        this.server = server
        return redirectUriOf(server)
      })
      .finally(() => { this.opening = null })
    return this.opening
  }

  close(): void {
    this.server?.close()
    this.server?.closeIdleConnections()
    this.server = null
  }

  private bind(port: number): Promise<Server> {
    return new Promise((resolve, reject) => {
      const server = createServer((request, response) => {
        const url = requestUrl(request, 'http://127.0.0.1')
        if (request.method !== 'GET' || url?.pathname !== INTEGRATION_OAUTH_LOOPBACK_PATH) {
          response.writeHead(404, { connection: 'close' }).end('Not found')
          return
        }
        void this.answer(url.searchParams).then((page) => {
          response.writeHead(page.status, { 'content-type': 'text/html; charset=utf-8', connection: 'close' })
          response.end(page.html)
        })
      })
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve(server)
      })
    })
  }
}

function redirectUriOf(server: Server): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${INTEGRATION_OAUTH_LOOPBACK_PATH}`
}
