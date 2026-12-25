import type { Readable, Writable } from 'node:stream'
import { z } from 'zod'

const MAX_LINE_BYTES = 16 * 1024 * 1024
const STDERR_TAIL_LINES = 40

export class AcpRequestError extends Error {
  constructor(readonly method: string, readonly code: number, message: string, readonly data?: z.core.util.JSONType) {
    super(message)
    this.name = 'AcpRequestError'
  }
}

const LOST_SESSION = /\b(?:session|conversation)\b[^\n]{0,80}\b(?:not found|does not exist|no longer exists)\b|\b(?:no such|unknown) (?:session|conversation)\b/i

export function isLostSession(error: AcpRequestError): boolean {
  return error.code === -32002 || LOST_SESSION.test(error.message)
}

export class AcpConnectionClosedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AcpConnectionClosedError'
  }
}

export class AcpRequestTimeoutError extends Error {
  constructor(readonly method: string, readonly timeoutMs: number) {
    super(`The agent did not answer ${method} within ${Math.max(1, Math.round(timeoutMs / 1000))} seconds.`)
    this.name = 'AcpRequestTimeoutError'
  }
}

export class AcpRequestAbortedError extends Error {
  constructor(readonly method: string) {
    super(`Solus stopped waiting for ${method}.`)
    this.name = 'AcpRequestAbortedError'
  }
}

export interface AcpRequestLimits {
  signal?: AbortSignal
  timeoutMs?: number
}

const withdrawnRequestSchema = z.looseObject({ requestId: z.union([z.string(), z.number()]) })

const messageSchema = z.looseObject({
  jsonrpc: z.literal('2.0').optional(),
  id: z.union([z.number(), z.string()]).nullish(),
  method: z.string().optional(),
  params: z.json().optional(),
  result: z.json().optional(),
  error: z.looseObject({ code: z.number(), message: z.string(), data: z.json().optional() }).optional(),
})

type JsonValue = z.core.util.JSONType

export interface AcpStreams {
  stdin: Writable
  stdout: Readable
  stderr?: Readable | null
}

export interface AcpConnectionHandlers {
  onNotification(method: string, params: JsonValue | undefined): void
  onRequest(method: string, params: JsonValue | undefined, withdrawn: AbortSignal): Promise<JsonValue>
  onStderrLine?(line: string): void
  onClose?(error: AcpConnectionClosedError): void
}

interface OpenRequest {
  method: string
  resolve(result: JsonValue | undefined): void
  reject(error: Error): void
}

export class AcpConnection {
  private nextId = 1
  private readonly open = new Map<number, OpenRequest>()
  private readonly answering = new Map<number | string, AbortController>()
  private buffer = ''
  private closedError: AcpConnectionClosedError | null = null
  private readonly stderrTail: string[] = []

  constructor(private readonly streams: AcpStreams, private readonly handlers: AcpConnectionHandlers) {
    streams.stdout.setEncoding('utf8')
    streams.stdout.on('data', (chunk: string) => this.onData(chunk))
    streams.stdout.on('end', () => this.close('The agent closed its output.'))
    streams.stdin.on('error', () => this.close('The agent closed its input.'))
    if (streams.stderr) {
      streams.stderr.setEncoding('utf8')
      let pending = ''
      streams.stderr.on('data', (chunk: string) => {
        const lines = `${pending}${chunk}`.split('\n')
        pending = lines.pop() ?? ''
        if (pending.length > MAX_LINE_BYTES) pending = ''
        for (const line of lines) this.onStderrLine(line.replace(/\r$/, ''))
      })
    }
  }

  get isClosed(): boolean {
    return this.closedError !== null
  }

  get recentStderr(): string[] {
    return [...this.stderrTail]
  }

  request(method: string, params: JsonValue, limits: AcpRequestLimits = {}): Promise<JsonValue | undefined> {
    if (this.closedError) return Promise.reject(this.closedError)
    const { signal, timeoutMs } = limits
    if (signal?.aborted) return Promise.reject(new AcpRequestAbortedError(method))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const onAbort = () => abandon(new AcpRequestAbortedError(method))
      const release = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
      const abandon = (error: Error) => {
        if (!this.open.delete(id)) return
        release()
        reject(error)
      }
      this.open.set(id, {
        method,
        resolve: (result) => { release(); resolve(result) },
        reject: (error) => { release(); reject(error) },
      })
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => abandon(new AcpRequestTimeoutError(method, timeoutMs)), timeoutMs)
        timer.unref?.()
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: JsonValue): void {
    if (this.closedError) return
    this.write({ jsonrpc: '2.0', method, params })
  }

  close(reason: string): void {
    if (this.closedError) return
    const error = new AcpConnectionClosedError(reason)
    this.closedError = error
    for (const request of this.open.values()) request.reject(error)
    this.open.clear()
    this.handlers.onClose?.(error)
  }

  private write(message: JsonValue): void {
    if (!this.streams.stdin.writable) {
      this.close('The agent closed its input.')
      return
    }
    this.streams.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private onStderrLine(line: string): void {
    if (!line) return
    this.stderrTail.push(line)
    if (this.stderrTail.length > STDERR_TAIL_LINES) this.stderrTail.shift()
    this.handlers.onStderrLine?.(line)
  }

  private onData(chunk: string): void {
    if (this.closedError) return
    this.buffer += chunk
    let newline: number
    while ((newline = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.onLine(line)
      if (this.closedError) return
    }
    if (this.buffer.length > MAX_LINE_BYTES) this.close('The agent sent a protocol line that is too large.')
  }

  private onLine(line: string): void {
    let parsed: z.infer<typeof messageSchema>
    try {
      const result = messageSchema.safeParse(JSON.parse(line))
      if (!result.success) return
      parsed = result.data
    } catch {
      return
    }
    const { id, method } = parsed
    if (method !== undefined && id !== undefined && id !== null) {
      void this.answer(id, method, parsed.params)
      return
    }
    if (method === '$/cancel_request') {
      const withdrawn = withdrawnRequestSchema.safeParse(parsed.params)
      if (withdrawn.success) this.answering.get(withdrawn.data.requestId)?.abort()
      return
    }
    if (method !== undefined) {
      this.handlers.onNotification(method, parsed.params)
      return
    }
    const requestId = z.number().safeParse(id)
    if (!requestId.success) return
    const request = this.open.get(requestId.data)
    if (!request) return
    this.open.delete(requestId.data)
    if (parsed.error) request.reject(new AcpRequestError(request.method, parsed.error.code, parsed.error.message, parsed.error.data))
    else request.resolve(parsed.result)
  }

  private async answer(id: number | string, method: string, params: JsonValue | undefined): Promise<void> {
    const withdrawn = new AbortController()
    this.answering.set(id, withdrawn)
    try {
      const result = await this.handlers.onRequest(method, params, withdrawn.signal)
      this.write({ jsonrpc: '2.0', id, result })
    } catch (error) {
      const code = error instanceof AcpRequestError ? error.code : -32603
      this.write({ jsonrpc: '2.0', id, error: { code, message: error instanceof Error ? error.message : String(error) } })
    } finally {
      this.answering.delete(id)
    }
  }
}

export function methodNotFound(method: string): AcpRequestError {
  return new AcpRequestError(method, -32601, `Method not found: ${method}`)
}
