import { Readable } from 'node:stream'

export function webStreamOf(stream: Readable): ReadableStream {
  const webStream = Readable.toWeb(stream)
  if (!(webStream instanceof ReadableStream)) throw new Error('This runtime has two kinds of web stream.')
  return webStream
}

/**
 * Streams `bytes` from the first read until the client leaves. Pass the request's signal: the HTTP server does
 * not cancel a body whose client left before the first write, and the file behind it would then stay open.
 */
export function streamUntilAborted(bytes: AsyncGenerator<Uint8Array>, signal?: AbortSignal): ReadableStream<Uint8Array> {
  let stop = () => {}
  const finish = () => {
    signal?.removeEventListener('abort', stop)
    return bytes.return(undefined).catch(() => {})
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      stop = () => {
        void finish()
        controller.close()
      }
      if (signal?.aborted) stop()
      else signal?.addEventListener('abort', stop, { once: true })
    },
    async pull(controller) {
      const next = await bytes.next().catch((error) => {
        signal?.removeEventListener('abort', stop)
        throw error
      })
      if (signal?.aborted) return
      if (!next.done) return controller.enqueue(next.value)
      signal?.removeEventListener('abort', stop)
      controller.close()
    },
    async cancel() {
      await finish()
    },
  }, { highWaterMark: 0 })
}
