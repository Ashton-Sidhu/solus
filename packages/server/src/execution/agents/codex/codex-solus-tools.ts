import { solusAgentToolName } from '@solus/contracts/agent-tools'
import type { PermissionOption } from '@solus/contracts/types'
import type { PendingToolApproval } from '../agent-backend'
import { providerHistoryInstanceId } from '../../seats/provider-runtime'
import type { AgentRunRequest } from '../agent-runner'
import type { McpServerElicitationRequestParams } from './generated/v2'
import { z } from 'zod'
import type { AgentTool } from '../tools/agent-tool'
import type { RunToolAccess } from '../tools/agent-tool-endpoint'

export const SOLUS_MCP_SERVER = 'solus'
export const SOLUS_DIRECT_MCP_SERVER = 'solus-direct'
const SOLUS_MCP_SERVERS: ReadonlySet<string> = new Set([SOLUS_MCP_SERVER, SOLUS_DIRECT_MCP_SERVER])

export function isSolusMcpServer(name: string | undefined): boolean {
  return !!name && SOLUS_MCP_SERVERS.has(name)
}

const SOLUS_TOOL_TIMEOUT_SEC = 65 * 60

export function isProjectApprovalTool(tool: AgentTool, builtInTools?: ReadonlySet<string>): boolean {
  return !tool.requiresApproval && !!builtInTools?.has(tool.name) && solusAgentToolName(tool.name) === tool.name
}

export function codexSolusServers(access: RunToolAccess, tools: AgentTool[], toolsDigest = '', approvalTools?: ReadonlySet<string>) {
  const url = toolsDigest ? `${access.url}${access.url.includes('?') ? '&' : '?'}tools=${toolsDigest}` : access.url
  const overrides = tools.filter((tool) => isProjectApprovalTool(tool, approvalTools))
  const server = {
    url, http_headers: { Authorization: access.authorization }, tool_timeout_sec: SOLUS_TOOL_TIMEOUT_SEC,
    default_tools_approval_mode: 'approve',
    ...(overrides.length && { tools: Object.fromEntries(overrides.map((tool) => [tool.name, { approval_mode: 'auto' }])) }),
  }
  const direct = tools.filter((tool) => tool.alwaysLoad).map((tool) => tool.name)
  if (direct.length === 0) return { [`mcp_servers.${SOLUS_MCP_SERVER}`]: server }
  return {
    [`mcp_servers.${SOLUS_MCP_SERVER}`]: { ...server, disabled_tools: direct },
    [`mcp_servers.${SOLUS_DIRECT_MCP_SERVER}`]: { ...server, enabled_tools: direct, omit_tools_from: ['deferred'] },
  }
}

const toolApprovalSchema = z.object({
  mode: z.enum(['form', 'openai/form']),
  serverName: z.enum([SOLUS_MCP_SERVER, SOLUS_DIRECT_MCP_SERVER]),
  requestedSchema: z.object({
    $schema: z.string().optional(),
    type: z.literal('object').optional(),
    properties: z.object({}).strict().optional(),
    required: z.array(z.string()).max(0).optional(),
  }).strict(),
  _meta: z.object({
    codex_approval_kind: z.literal('mcp_tool_call'),
    codex_requires_user_input: z.literal(false).optional(),
    codex_sensitive_action: z.literal(false).optional(),
    tool_name: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    tool_params: z.record(z.string(), z.json()).nullish(),
    persist: z.union([z.array(z.string()), z.literal('session')]).optional(),
  }),
})

export interface SolusApprovalScope {
  project: NonNullable<AgentRunRequest['approvalProject']>
  personKey: string
  instanceId: string
  tools: readonly AgentTool[]
}

export function solusApprovalScope(request: AgentRunRequest, personKey: string | null | undefined, tools: AgentTool[]): SolusApprovalScope | undefined {
  const project = request.approvalProject
  if (!project || !personKey || request.persistence !== 'session' || request.operation === 'compact' || request.bare || request.unattended
    || request.permissionMode === 'full-access' || request.permissionMode === 'plan') return
  const instanceId = request.providerRuntime ? providerHistoryInstanceId(request.providerRuntime.historyReference, personKey) : 'codex'
  return { project, personKey, instanceId, tools }
}

export function solusToolApproval(params: McpServerElicitationRequestParams, scope: SolusApprovalScope) {
  const parsed = toolApprovalSchema.safeParse(params)
  if (!parsed.success) return null
  const { serverName: server, _meta: meta } = parsed.data
  const tool = meta.tool_name
  const registered = scope.tools.find((entry) => entry.name === tool)
  if (!registered || !isProjectApprovalTool(registered, scope.project.tools)) return null
  if (server !== (registered.alwaysLoad ? SOLUS_DIRECT_MCP_SERVER : SOLUS_MCP_SERVER)) return null
  const approval: PendingToolApproval = { tool, allowSession: !!meta.persist?.includes('session') }
  const options: PermissionOption[] = [{ id: 'accept', label: 'Allow once', kind: 'allow' }]
  if (approval.allowSession) options.push({ id: 'acceptForSession', label: 'Allow for session', kind: 'allow' })
  if (meta.persist?.includes('always')) {
    approval.project = {
      personKey: scope.personKey,
      approval: { projectId: scope.project.id, projectName: scope.project.name, instanceId: scope.instanceId, server, tool },
    }
    options.push({ id: 'acceptForProject', label: 'Always allow in this project', kind: 'allow' })
  }
  options.push({ id: 'decline', label: 'Deny', kind: 'deny' })
  return { approval, options, toolInput: meta.tool_params ?? {} }
}

const startedSolusCallSchema = z.object({
  item: z.object({
    type: z.literal('mcpToolCall'),
    id: z.string(),
    server: z.string().refine(isSolusMcpServer),
    tool: z.string(),
    arguments: z.json().optional(),
  }),
})

interface StartedCall {
  itemId: string
  tool: string
  argumentsJson: string
}

const ITEM_WAIT_MS = 2000

export class SolusCallItems {
  private started: StartedCall[] = []
  private waiters: Array<() => void> = []

  noteStarted(notification: z.input<typeof startedSolusCallSchema>): void {
    const started = startedSolusCallSchema.safeParse(notification)
    if (!started.success) return
    const { id, tool, arguments: args } = started.data.item
    this.started.push({ itemId: id, tool, argumentsJson: JSON.stringify(args ?? {}) })
    for (const wake of this.waiters.splice(0)) wake()
  }

  async claim(tool: string, argumentsJson: string): Promise<string | undefined> {
    const deadline = Date.now() + ITEM_WAIT_MS
    for (;;) {
      const itemId = this.take(tool, argumentsJson)
      if (itemId || Date.now() >= deadline) return itemId
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, deadline - Date.now())
        this.waiters.push(() => { clearTimeout(timer); resolve() })
      })
    }
  }

  private take(tool: string, argumentsJson: string): string | undefined {
    const index = this.started.findIndex((call) => call.tool === tool && call.argumentsJson === argumentsJson)
    const chosen = index >= 0 ? index : this.started.findIndex((call) => call.tool === tool)
    if (chosen < 0) return undefined
    return this.started.splice(chosen, 1)[0]!.itemId
  }
}
