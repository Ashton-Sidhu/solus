import { z } from 'zod'
import { BROWSER_RING_LIMIT, type BrowserConsoleEntry, type BrowserNetworkEntry } from '@solus/contracts/browser-types'
import { cutText } from '@solus/contracts/text-cut'
import { diagnosticText, diagnosticUrl } from './snapshot-diagnostics'

const consoleApiSchema = z.object({
  type: z.string().optional(),
  args: z.array(z.object({
    value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    description: z.string().optional(),
  })),
})

const logEntrySchema = z.object({
  entry: z.object({ level: z.string().optional(), text: z.string(), url: z.string().optional() }),
})

const responseSchema = z.object({ url: z.string().min(1), status: z.number() })
const requestSchema = z.object({
  requestId: z.string(),
  request: z.object({ method: z.string(), url: z.string() }),
  redirectResponse: responseSchema.optional(),
})
const receivedSchema = z.object({ requestId: z.string(), response: responseSchema })
const finishedSchema = z.object({ requestId: z.string() })
const failedSchema = finishedSchema.extend({ errorText: z.string().default('Request failed') })

export type DiagnosticEventParams =
  | z.input<typeof consoleApiSchema>
  | z.input<typeof logEntrySchema>
  | z.input<typeof requestSchema>
  | z.input<typeof receivedSchema>
  | z.input<typeof finishedSchema>
  | z.input<typeof failedSchema>

function consoleLevel(raw?: string): BrowserConsoleEntry['level'] {
  switch (raw) {
    case 'error':
    case 'assert':
      return 'error'
    case 'warning':
    case 'warn':
      return 'warn'
    case 'debug':
    case 'verbose':
      return 'debug'
    case 'info':
      return 'info'
    default:
      return 'log'
  }
}

function append<Entry>(ring: Entry[], entry: Entry): void {
  ring.push(entry)
  if (ring.length > BROWSER_RING_LIMIT) ring.shift()
}

export class BrowserDiagnostics {
  readonly console: BrowserConsoleEntry[] = []
  readonly network: BrowserNetworkEntry[] = []
  private readonly requests = new Map<string, Pick<BrowserNetworkEntry, 'method' | 'url' | 'status'>>()

  constructor(private readonly onFailure?: (requestId: string) => void) {}

  readonly handlers = new Map<string, (params: DiagnosticEventParams) => void>([
    ['Runtime.consoleAPICalled', params => {
      const parsed = consoleApiSchema.safeParse(params)
      if (!parsed.success) return
      const text = diagnosticText(parsed.data.args
        .map(arg => arg.value === undefined ? arg.description ?? '' : String(arg.value))
        .join(' '))
      if (text) append(this.console, { at: Date.now(), level: consoleLevel(parsed.data.type), text })
    }],
    ['Log.entryAdded', params => {
      const parsed = logEntrySchema.safeParse(params)
      if (!parsed.success) return
      const { entry } = parsed.data
      const text = diagnosticText(entry.text)
      if (!text) return
      const record: BrowserConsoleEntry = { at: Date.now(), level: consoleLevel(entry.level), text }
      if (entry.url) record.source = diagnosticUrl(entry.url)
      append(this.console, record)
    }],
    ['Network.requestWillBeSent', params => {
      const parsed = requestSchema.safeParse(params)
      if (!parsed.success) return
      const { requestId, request, redirectResponse } = parsed.data
      if (redirectResponse) this.recordResponse(requestId, redirectResponse)
      this.requests.delete(requestId)
      this.requests.set(requestId, { method: cutText(request.method, 32), url: diagnosticUrl(request.url), status: 0 })
      if (this.requests.size > BROWSER_RING_LIMIT) this.requests.delete(this.requests.keys().next().value!)
    }],
    ['Network.responseReceived', params => {
      const parsed = receivedSchema.safeParse(params)
      if (parsed.success) this.recordResponse(parsed.data.requestId, parsed.data.response)
    }],
    ['Network.loadingFinished', params => {
      const parsed = finishedSchema.safeParse(params)
      if (parsed.success) this.requests.delete(parsed.data.requestId)
    }],
    ['Network.loadingFailed', params => {
      const parsed = failedSchema.safeParse(params)
      if (!parsed.success) return
      const { requestId, errorText } = parsed.data
      this.onFailure?.(requestId)
      const request = this.requests.get(requestId)
      this.requests.delete(requestId)
      append(this.network, {
        at: Date.now(),
        method: request?.method ?? '?',
        url: request?.url ?? '(unknown URL)',
        status: request?.status ?? 0,
        failure: diagnosticText(errorText) || 'Request failed',
      })
    }],
  ])

  clearRequests(): void {
    this.requests.clear()
  }

  private recordResponse(requestId: string, response: z.output<typeof responseSchema>): void {
    const request = this.requests.get(requestId)
    if (request) request.status = response.status
    append(this.network, {
      at: Date.now(),
      method: request?.method ?? '?',
      url: diagnosticUrl(response.url),
      status: response.status,
    })
  }
}
