import { z } from 'zod'
import {
  MCP_APP_MAX_DATA_BYTES,
  MCP_APP_MAX_MODEL_CONTEXT_CHARS,
  MCP_APP_PROTOCOL_VERSION,
  type McpAppCancelReason,
  type McpAppLiveDocument,
  type McpAppPermission,
  type McpAppSnapshot,
  type McpAppToolInfo,
} from '@solus/contracts/mcp-apps'
import { MCP_APP_DISPLAY_MODES, MCP_APP_MAX_HEIGHT, type McpAppDisplayMode, type McpAppHostContext } from './mcp-app-context'
import { mcpAppGrantedPermissions } from './mcp-app-permissions'
import { healPartialJson } from './partial-json'

export interface McpAppHostOptions {
  snapshot: McpAppSnapshot | McpAppLiveDocument
  title: string
  context(): McpAppHostContext
  permissions(): readonly McpAppPermission[]
  post(json: string): void
  toolInfo(name: string): Promise<McpAppToolInfo>
  callTool(name: string, argumentsJson: string, approved: boolean): Promise<string>
  readResource(uri: string): Promise<string>
  confirm(title: string, detail: string, format: McpAppConfirmFormat): Promise<boolean>
  sendMessage(text: string): Promise<void>
  updateModelContext(text: string): Promise<void>
  openLink(url: string): Promise<void>
  displayMode(mode: McpAppDisplayMode): McpAppDisplayMode
  declaredDisplayModes?(modes: readonly McpAppDisplayMode[] | null): void
  resize(height: number): void
  close(cancelled?: McpAppCancelReason): void
  clock?: McpAppClock
}

export type McpAppConfirmFormat = 'arguments' | 'text'

export interface McpAppClock {
  now(): number
  schedule(run: () => void, ms: number): () => void
}

export interface McpAppLiveCall {
  input: string
  end: null | 'completed' | McpAppCancelReason
}

export type McpAppHost = ReturnType<typeof createMcpAppHost>

const MAX_PENDING_REQUESTS = 16
const MIN_HEIGHT = 80
const TEARDOWN_TIMEOUT_MS = 1500
const MAX_LOG_CHARS = 2000
const MAX_LOG_MESSAGES = 100
export const MCP_APP_PARTIAL_INPUT_INTERVAL_MS = 100
export const MCP_APP_CAPTURE_WAIT_MS = 15_000
const CALL_NOT_ENDED = 'The tool call has not ended.'
const systemClock: McpAppClock = {
  now: () => Date.now(),
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

const envelopeSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string().max(256), z.number()]).optional(),
  method: z.string().max(256),
  params: z.unknown().optional(),
})
type Envelope = z.infer<typeof envelopeSchema>
const responseSchema = z.object({ jsonrpc: z.literal('2.0'), id: z.string().max(256), result: z.unknown().optional(), error: z.unknown().optional() })

const toolCallSchema = z.object({ name: z.string().min(1).max(256), arguments: z.record(z.string(), z.json()).default({}) })
const textBlockSchema = z.object({ type: z.literal('text'), text: z.string().max(64_000) })
const messageSchema = z.object({ role: z.literal('user'), content: z.union([textBlockSchema, z.array(textBlockSchema).min(1).max(32)]) })
const resourceReadSchema = z.object({ uri: z.string().min(1).max(4096) })
const openLinkSchema = z.object({ url: z.url().refine((url) => /^https?:\/\//i.test(url)) })
const displayModeSchema = z.object({ mode: z.enum(MCP_APP_DISPLAY_MODES) })
const initializeSchema = z.object({
  appCapabilities: z.object({ availableDisplayModes: z.array(z.string().max(32)).max(16).optional() }).optional(),
}).catch({})
const sizeSchema = z.object({ height: z.number().finite().positive() })
const modelContextSchema = z.object({
  content: z.array(z.object({ type: z.string().max(64), text: z.string().optional() })).max(32).optional(),
  structuredContent: z.record(z.string(), z.json()).optional(),
})
const logSchema = z.object({
  level: z.string().max(32),
  logger: z.string().max(256).optional(),
  data: z.union([z.string(), z.json().transform((value) => JSON.stringify(value))]).default(''),
})

export function mcpAppGrantedDisplayMode(
  requested: McpAppDisplayMode,
  host: Pick<McpAppHostContext, 'displayMode' | 'availableDisplayModes'>,
  declared: readonly McpAppDisplayMode[] | null,
): McpAppDisplayMode {
  if (!host.availableDisplayModes.includes(requested)) return host.displayMode
  if (declared ? !declared.includes(requested) : requested === 'pip') return host.displayMode
  return requested
}

export function mcpAppOffersDisplayMode(
  mode: McpAppDisplayMode,
  availableDisplayModes: readonly McpAppDisplayMode[],
  declared: readonly McpAppDisplayMode[] | null,
): boolean {
  return mode === 'inline' || (availableDisplayModes.includes(mode) && (!declared || declared.includes(mode)))
}

function modelContextText({ content = [], structuredContent }: z.infer<typeof modelContextSchema>): string {
  if (content.some((block) => block.type !== 'text')) throw new Error('Only text context is supported.')
  const text = [...content.map((block) => block.text ?? ''), structuredContent ? JSON.stringify(structuredContent) : '']
    .filter(Boolean).join('\n\n').trim()
  if (text.length > MCP_APP_MAX_MODEL_CONTEXT_CHARS) throw new Error('This context is too large for the agent.')
  return text
}

class DeclinedError extends Error {
  constructor() {
    super('Declined by the user.')
  }
}

export function createMcpAppHost(options: McpAppHostOptions) {
  const clock = options.clock ?? systemClock
  let disposed = false
  let initialized = false
  let closing = false
  let pending = 0
  let modelContext = ''
  let declaredModes: McpAppDisplayMode[] | null = null
  let logged = 0
  let nextRequestId = 0
  const answers = new Map<string, () => void>()
  const saved = 'toolResultJson' in options.snapshot ? options.snapshot : null
  let inputJson: string | null = saved?.toolInputJson ?? null
  let resultJson: string | null = saved?.toolResultJson ?? null
  let cancelled: McpAppCancelReason | null = null
  let partialJson: string | null = null
  let sentPartialJson: string | null = null
  let partialSentAt = Number.NEGATIVE_INFINITY
  let cancelPartial: (() => void) | null = null
  let cancelCaptureWait: (() => void) | null = null

  const post = (json: string) => {
    if (!disposed) options.post(json)
  }
  const notify = (method: string, paramsJson: string) => post(`{"jsonrpc":"2.0","method":${JSON.stringify(method)},"params":${paramsJson}}`)
  const reply = (id: string | number, resultJson: string) => post(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":${resultJson}}`)
  const fail = (id: string | number, message: string) => post(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } }))
  const requireResult = () => {
    if (resultJson === null) throw new Error(CALL_NOT_ENDED)
  }
  const clearTimers = () => {
    cancelPartial?.()
    cancelCaptureWait?.()
    cancelPartial = cancelCaptureWait = null
  }

  const sendPartial = () => {
    cancelPartial = null
    if (!initialized || inputJson !== null || cancelled || partialJson === null || partialJson === sentPartialJson) return
    sentPartialJson = partialJson
    partialSentAt = clock.now()
    notify('ui/notifications/tool-input-partial', `{"arguments":${partialJson}}`)
  }
  const schedulePartial = () => {
    if (cancelPartial) return
    const wait = partialSentAt + MCP_APP_PARTIAL_INPUT_INTERVAL_MS - clock.now()
    if (wait <= 0) sendPartial()
    else cancelPartial = clock.schedule(sendPartial, wait)
  }
  const sendInput = () => notify('ui/notifications/tool-input', `{"arguments":${inputJson}}`)
  const sendResult = () => notify('ui/notifications/tool-result', resultJson ?? '{}')

  function takeInput(json: string): void {
    if (inputJson !== null) return
    inputJson = json
    cancelPartial?.()
    cancelPartial = null
    if (initialized) sendInput()
  }

  function cancel(reason: McpAppCancelReason): void {
    if (cancelled || resultJson !== null) return
    cancelled = reason
    clearTimers()
    if (initialized) notify('ui/notifications/tool-cancelled', JSON.stringify({ reason }))
    void close()
  }

  const approve = async (title: string, detail: string, format: McpAppConfirmFormat = 'text') => {
    if (!(await options.confirm(title, detail, format)) || disposed) throw new DeclinedError()
  }

  function takeDeclaredModes({ appCapabilities }: z.infer<typeof initializeSchema>): void {
    const declared = appCapabilities?.availableDisplayModes
    declaredModes = declared ? MCP_APP_DISPLAY_MODES.filter((mode) => declared.includes(mode)) : null
    options.declaredDisplayModes?.(declaredModes)
  }

  async function answer({ method, params }: Envelope): Promise<string> {
    switch (method) {
      case 'ui/initialize':
        takeDeclaredModes(initializeSchema.parse(params))
        return JSON.stringify({
          protocolVersion: MCP_APP_PROTOCOL_VERSION,
          hostInfo: { name: 'solus', version: '1.0.0' },
          hostCapabilities: {
            openLinks: {},
            serverTools: {},
            serverResources: {},
            logging: {},
            message: { text: {} },
            updateModelContext: { text: {}, structuredContent: {} },
            sandbox: { csp: options.snapshot.csp, permissions: mcpAppGrantedPermissions(options.permissions()) },
          },
          hostContext: options.context(),
        })
      case 'ping':
        return '{}'
      case 'tools/call': {
        requireResult()
        const call = toolCallSchema.parse(params)
        const tool = await options.toolInfo(call.name)
        if (!tool.callable) throw new Error(tool.refusal ?? 'This app cannot call that tool.')
        const argumentsJson = JSON.stringify(call.arguments)
        if (!tool.readOnly) await approve(`Allow ${tool.title}?`, JSON.stringify(call.arguments, null, 2), 'arguments')
        else if (disposed) throw new DeclinedError()
        return JSON.stringify(JSON.parse(await options.callTool(call.name, argumentsJson, !tool.readOnly)))
      }
      case 'resources/read': {
        requireResult()
        const { uri } = resourceReadSchema.parse(params)
        return JSON.stringify(JSON.parse(await options.readResource(uri)))
      }
      case 'ui/message': {
        const { content } = messageSchema.parse(params)
        const text = (Array.isArray(content) ? content : [content]).map((block) => block.text).join('\n').trim()
        if (!text) throw new Error('The message is empty.')
        await approve('Send this message?', text)
        await options.sendMessage(text)
        return '{}'
      }
      case 'ui/update-model-context': {
        requireResult()
        const text = modelContextText(modelContextSchema.parse(params))
        if (text === modelContext) return '{}'
        await options.updateModelContext(text)
        modelContext = text
        return '{}'
      }
      case 'ui/open-link': {
        const { url } = openLinkSchema.parse(params)
        await approve('Open this link?', url)
        await options.openLink(url)
        return '{}'
      }
      case 'ui/request-display-mode': {
        const { mode } = displayModeSchema.parse(params)
        const context = options.context()
        const granted = mcpAppGrantedDisplayMode(mode, context, declaredModes)
        return JSON.stringify({ mode: granted === context.displayMode ? granted : options.displayMode(granted) })
      }
      default:
        throw new Error(`Unsupported app request: ${method}`)
    }
  }

  function onNotification({ method, params }: Envelope): void {
    if (method === 'ui/notifications/initialized') {
      if (initialized) return
      initialized = true
      if (inputJson !== null) sendInput()
      else sendPartial()
      if (resultJson !== null) sendResult()
      else if (cancelled) notify('ui/notifications/tool-cancelled', JSON.stringify({ reason: cancelled }))
    } else if (method === 'ui/notifications/size-changed') {
      const size = sizeSchema.safeParse(params)
      if (size.success) options.resize(Math.min(MCP_APP_MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(size.data.height))))
    } else if (method === 'ui/notifications/request-teardown') {
      void close()
    } else if (method === 'notifications/message') {
      const entry = logSchema.safeParse(params)
      if (entry.success) log(entry.data)
    }
  }

  function log({ level, logger, data }: z.infer<typeof logSchema>): void {
    if (logged > MAX_LOG_MESSAGES) return
    logged++
    const line = logged > MAX_LOG_MESSAGES ? 'Further log messages of this app are dropped.' : `${logger ? `${logger}: ` : ''}${data}`
    console.debug(`[MCP App ${options.title}] ${level}`, line.slice(0, MAX_LOG_CHARS))
  }

  async function close(): Promise<void> {
    if (closing || disposed) return
    closing = true
    if (initialized) {
      const id = `solus-${++nextRequestId}`
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, TEARDOWN_TIMEOUT_MS)
        answers.set(id, () => {
          clearTimeout(timer)
          resolve()
        })
        post(JSON.stringify({ jsonrpc: '2.0', id, method: 'ui/resource-teardown', params: {} }))
      })
      answers.delete(id)
    }
    if (!disposed) options.close(cancelled ?? undefined)
  }

  return {
    async receive(json: string): Promise<void> {
      if (disposed || json.length > MCP_APP_MAX_DATA_BYTES) return
      let message: unknown
      let envelope: Envelope
      try {
        message = JSON.parse(json)
        envelope = envelopeSchema.parse(message)
      } catch {
        const response = responseSchema.safeParse(message)
        if (response.success) answers.get(response.data.id)?.()
        return
      }
      const { id } = envelope
      if (id === undefined) return onNotification(envelope)
      if (pending >= MAX_PENDING_REQUESTS) return fail(id, 'Too many app requests.')
      pending++
      try {
        reply(id, await answer(envelope))
      } catch (error) {
        fail(id, error instanceof Error ? error.message : 'The app request failed.')
      } finally {
        pending--
      }
    },
    updateContext(): void {
      if (initialized) notify('ui/notifications/host-context-changed', JSON.stringify(options.context()))
    },
    close,
    followCall(call: McpAppLiveCall): void {
      if (disposed || saved || resultJson !== null || cancelled) return
      if (inputJson === null) {
        const whole = wholeArguments(call.input)
        if (whole !== null) takeInput(whole)
        else if (call.end === null) {
          const healed = jsonObjectSchema.safeParse(healPartialJson(call.input))
          if (healed.success) {
            partialJson = JSON.stringify(healed.data)
            if (initialized) schedulePartial()
          }
        }
      }
      if (call.end === 'completed') cancelCaptureWait ??= clock.schedule(() => cancel('failed'), MCP_APP_CAPTURE_WAIT_MS)
      else if (call.end) cancel(call.end)
    },
    toolResult(call: Pick<McpAppSnapshot, 'toolInputJson' | 'toolResultJson'>): void {
      if (disposed || resultJson !== null || cancelled) return
      clearTimers()
      takeInput(call.toolInputJson)
      resultJson = call.toolResultJson
      if (initialized) sendResult()
    },
    dispose(): void {
      disposed = true
      clearTimers()
      for (const answer of answers.values()) answer()
    },
  }
}

const jsonObjectSchema = z.record(z.string(), z.json())

function wholeArguments(input: string): string | null {
  try {
    const value = jsonObjectSchema.safeParse(JSON.parse(input))
    return value.success ? JSON.stringify(value.data) : null
  } catch {
    return null
  }
}
