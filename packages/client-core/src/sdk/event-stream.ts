export interface ApiEvent<Data = string> {
  id: string | null
  event: string
  data: Data
}

export type ApiEvents<Data = string> = AsyncGenerator<ApiEvent<Data>, void>

const IDLE_LIMIT_MS = 60_000

async function readWithin(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('The event stream was silent for too long.')), IDLE_LIMIT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function eventOf(block: string): ApiEvent | null {
  const event: ApiEvent = { id: null, event: 'message', data: '' }
  const data: string[] = []
  let hasField = false
  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) continue
    const [, field = '', value = ''] = /^([^:]*)(?:: ?(.*))?$/s.exec(line) ?? []
    if (field === 'data') data.push(value)
    else if (field === 'event') event.event = value
    else if (field === 'id') event.id = value
    else continue
    hasField = true
  }
  event.data = data.join('\n')
  return hasField ? event : null
}

export async function* readEvents<Data>(body: ReadableStream<Uint8Array>, dataOf: (text: string) => Data): ApiEvents<Data> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    for (;;) {
      const { done, value } = await readWithin(reader)
      if (done) return
      pending = (pending + decoder.decode(value, { stream: true })).replace(/\r\n?/g, '\n')
      const blocks = pending.split('\n\n')
      pending = blocks.pop() ?? ''
      for (const block of blocks) {
        const event = eventOf(block)
        if (event) yield { ...event, data: dataOf(event.data) }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
