import type { Stream } from 'node:stream'

export class StderrTail {
  private text = ''
  bytes = 0

  constructor(stream: Stream | null, private readonly maxLength: number) {
    stream?.on('data', (chunk: Buffer | string) => {
      this.bytes += Buffer.byteLength(chunk)
      if (this.maxLength) this.text = (this.text + chunk.toString()).slice(-this.maxLength)
    })
  }

  get tail(): string | undefined {
    return this.text.trim() ? this.text : undefined
  }
}
