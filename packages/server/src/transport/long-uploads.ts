import type { IncomingMessage, Server } from 'http'
import { Duplex } from 'stream'

const UPLOAD_STALL_TIMEOUT_MS = 2 * 60_000

const uploadSockets = new WeakSet<Duplex>()

export async function* readLongUpload(request: IncomingMessage, stallTimeoutMs = UPLOAD_STALL_TIMEOUT_MS): AsyncGenerator<Uint8Array> {
  const { socket } = request
  uploadSockets.add(socket)
  request.setTimeout(stallTimeoutMs)
  try {
    yield* request
  } finally {
    uploadSockets.delete(socket)
  }
}

export function keepLongUploadsOpen<T extends Server>(server: T): T {
  const emit = server.emit.bind(server)
  server.emit = (event: string, ...args: unknown[]) => {
    const [error, socket] = args
    const isUploadTimeout = event === 'clientError' && error instanceof Error && 'code' in error
      && error.code === 'ERR_HTTP_REQUEST_TIMEOUT' && socket instanceof Duplex && uploadSockets.has(socket)
    return isUploadTimeout || emit(event, ...args)
  }
  return server
}
