import { randomBytes } from 'crypto'
import { dialHostSocket } from '@solus/client-core/host-socket'
import { hostForUrl } from '@solus/contracts/entrypoint'
import { isProcessAlive, localConnectHost, readLockFile, type RuntimePaths } from './runtime'

export function requireRunningServerUrl(paths: RuntimePaths): string {
  const lock = readLockFile(paths.lockFile)
  if (!lock || !isProcessAlive(lock.pid)) {
    throw new Error('The Solus server is not running. Start it with `solus service start` or `solus start`, then try again.')
  }
  return `http://${hostForUrl(localConnectHost(lock.host))}:${lock.port}`
}

export async function withLocalRpc<T>(serverUrl: string, body: (call: <R>(method: string, args?: unknown[], timeoutMs?: number) => Promise<R>) => Promise<T>): Promise<T> {
  const dialed = await dialHostSocket(serverUrl, { clientInstanceId: `cli-${randomBytes(12).toString('hex')}` }, { timeoutMs: 10_000 })
  if (!dialed.ok) throw new Error(`The local Solus server refused the CLI connection: ${dialed.message}`)
  const socket = dialed.socket
  try {
    return await body(async <R>(method: string, args: unknown[] = [], timeoutMs = 15_000) => {
      const envelope = await socket.call(method, args, timeoutMs)
      if (envelope.error) throw new Error(envelope.error.message ?? `${method} failed`)
      return envelope.result as R
    })
  } finally {
    socket.close()
  }
}
