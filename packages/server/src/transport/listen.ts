import type { Server as HttpServer } from 'node:http'
import { z } from 'zod'
import { createLogger } from '../logger'

const log = createLogger('main', 'listen')
const systemErrorSchema = z.object({ code: z.string().optional() })
const MAX_PORT_RETRIES = 20

export async function listenWithRetries(
  http: HttpServer,
  host: string,
  startPort: number,
  startupPage?: { port?: number; close(): void },
): Promise<number> {
  let nextPort = startupPage?.port ?? startPort
  startupPage?.close()
  for (let i = 0; i <= MAX_PORT_RETRIES; i++) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          http.off('listening', onListening)
          reject(err)
        }
        const onListening = () => {
          http.off('error', onError)
          resolve()
        }
        http.once('error', onError)
        http.once('listening', onListening)
        http.listen(nextPort, host)
      })
      const address = z.object({ port: z.number() }).safeParse(http.address())
      return address.success ? address.data.port : nextPort
    } catch (err) {
      const parsed = systemErrorSchema.safeParse(err)
      const code = parsed.success ? parsed.data.code : undefined
      if (code !== 'EADDRINUSE' || i === MAX_PORT_RETRIES) throw err
      log.info('port_in_use_retrying', { port: nextPort, nextPort: nextPort + 1 })
      nextPort += 1
    }
  }
  return nextPort
}
