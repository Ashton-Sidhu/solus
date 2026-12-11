import { Readable } from 'node:stream'

export function webStreamOf(stream: Readable): ReadableStream {
  const webStream = Readable.toWeb(stream)
  if (!(webStream instanceof ReadableStream)) throw new Error('This runtime has two kinds of web stream.')
  return webStream
}
