import { z } from 'zod'
import { Client, ProtocolError, type ElicitResult, type JSONRPCResponse } from '@modelcontextprotocol/client'
import { MCP_TASK_STATUSES } from '@solus/contracts/integrations/mcp-task'
import type { Integration } from '@solus/contracts/integration-types'
import type { AgentToolContext, AgentToolResult } from '../execution/agents/tools/agent-tool'
import type { UpstreamAddress } from './upstream-session'


export const MCP_TASKS_EXTENSION = 'io.modelcontextprotocol/tasks'

const TASK_HANDLE_CODE = -7_280_728

const taskSchema = z.object({
  taskId: z.string().min(1).max(1024),
  status: z.enum(MCP_TASK_STATUSES),
  statusMessage: z.string().optional(),
  ttlMs: z.number().nullable().optional(),
  pollIntervalMs: z.number().optional(),
})

export type McpTaskHandle = z.infer<typeof taskSchema>

export interface McpTaskCalls {
  hold(call: HeldMcpTask): Promise<AgentToolResult>
  holdsUpstream(address: UpstreamAddress): boolean
  processEnded(integrationId: string, personKey: string | null): void
}

export interface HeldMcpTask {
  integration: Integration
  tool: string
  personKey: string | null
  handle: McpTaskHandle
  context: AgentToolContext
  traceparent: string | null
}

export class ServerStoppedError extends Error {}

const inputRequestSchema = z.object({ method: z.string(), params: z.unknown().optional() })

const getTaskResultSchema = taskSchema.extend({
  inputRequests: z.record(z.string(), inputRequestSchema).optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
})
export type McpTaskState = z.infer<typeof getTaskResultSchema>

const emptyResultSchema = z.looseObject({})

export class TaskAwareClient extends Client {
  private endConnection: () => void = () => undefined
  readonly connectionEnded = new Promise<void>((resolve) => { this.endConnection = resolve })

  protected override _onclose(): void {
    super._onclose()
    this.endConnection()
  }

  protected override _onresponse(response: JSONRPCResponse): void {
    if ('result' in response && response.result.resultType === 'task') {
      super._onresponse({
        jsonrpc: '2.0',
        id: response.id,
        error: { code: TASK_HANDLE_CODE, message: 'The server answered with an MCP task, which Solus takes only for a tool call.', data: response.result },
      })
      return
    }
    super._onresponse(response)
  }
}

export function taskHandleOf(error: unknown): McpTaskHandle | null {
  if (!(error instanceof ProtocolError) || error.code !== TASK_HANDLE_CODE) return null
  const parsed = taskSchema.safeParse(error.data)
  return parsed.success ? parsed.data : null
}

export function isUnknownTask(error: unknown): boolean {
  return error instanceof ProtocolError && error.code === -32602
}

export class ServerTask {
  constructor(
    private readonly client: Client,
    private readonly taskId: string,
    private readonly options: { traceparent: string | null; timeout: number },
  ) {}

  status(): Promise<McpTaskState> {
    return this.client.request({ method: 'tasks/get', params: this.params() }, getTaskResultSchema, { timeout: this.options.timeout })
  }

  async answer(inputResponses: Record<string, ElicitResult>): Promise<void> {
    await this.client.request({ method: 'tasks/update', params: { ...this.params(), inputResponses } }, emptyResultSchema, { timeout: this.options.timeout })
  }

  async cancel(): Promise<void> {
    await this.client.request({ method: 'tasks/cancel', params: this.params() }, emptyResultSchema, { timeout: this.options.timeout })
  }

  private params(): { taskId: string; _meta?: { traceparent: string } } {
    const { traceparent } = this.options
    return traceparent ? { taskId: this.taskId, _meta: { traceparent } } : { taskId: this.taskId }
  }
}
