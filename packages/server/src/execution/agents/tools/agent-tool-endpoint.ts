import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { ToolSchema } from '@modelcontextprotocol/core'

import { Server, WebStandardStreamableHTTPServerTransport, type CallToolRequest, type CallToolResult, type ServerContext, type Tool } from '@modelcontextprotocol/server'
import { solusToolCallName } from '@solus/contracts/agent-tools'
import type { PermissionMode } from '@solus/contracts/types'
import type { AppAccess } from '@solus/contracts/host-api'
import type { Actor } from '../../../admission/actor'
import { withWorkspaceToolAuthority } from '../../../admission/workspace-tool-authority'
import { resolveHomePath } from '../../../platform/paths'
import { withActorScope } from '../../seats/acting-identity'
import type { AgentTool, AgentToolContext, AgentToolResult, RunToolChanges, RunToolWatch } from './agent-tool'
import type { AppOperationTool } from './app-tools'
import { appOperationRefusal, appToolHints, appToolRefusal, toolAccessRefusal } from './tool-access'
import { clientRequesterKey } from '../../orchestration/exchange'
import { advertisedInputSchema, assertUniqueAgentTools, enabledAgentTools, executeAgentTool } from './agent-tool'
import { listedProxyTools, parseToolCallProxy, parseToolSearchQuery, proxyTools, searchDeferredTools, TOOL_CALL, TOOL_SEARCH } from './deferred-tool-proxy'

export interface RunToolBinding {
  tools: AgentTool[]
  context: Omit<AgentToolContext, 'parentToolUseId'>
  permissionMode: () => PermissionMode
  approve(tool: AgentTool, input: ToolArguments, toolUseId: string | undefined): Promise<boolean>
  toolUseIdOf?(toolName: string, input: ToolArguments): Promise<string | undefined>
  deferProxy?: boolean
  toolChanges?: RunToolChanges
  toolWatch?: RunToolWatch
  toolRevision?: number
}

export type ToolArguments = CallToolRequest['params']['arguments']

export interface RunToolAccess {
  url: string
  authorization: string
  followToolChanges(onChanged: () => void): void
  release(): void
}

const bindings = new Map<string, RunToolBinding | undefined>()
const sessionTokens = new Map<string, string>()
const toolChangeStreams = new Map<string, Set<() => void>>()
let endpointUrl: string | null = null

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function setAgentToolEndpointUrl(url: string): void {
  endpointUrl = url
}

export function bindRunTools(binding: RunToolBinding, sessionId?: string): RunToolAccess {
  if (!endpointUrl) throw new Error('The host has no MCP endpoint yet.')
  assertUniqueAgentTools(binding.tools)
  const token = (sessionId ? sessionTokens.get(sessionId) : undefined) ?? randomBytes(32).toString('base64url')
  if (sessionId) sessionTokens.set(sessionId, token)
  const hash = tokenHash(token)
  bindings.set(hash, binding)
  if (!binding.toolChanges) toolChangeStreams.delete(hash)
  else if (!toolChangeStreams.has(hash)) toolChangeStreams.set(hash, new Set())
  let isReleased = false
  const release = () => {
    isReleased = true
    binding.toolWatch?.stop()
    if (bindings.get(hash) !== binding) return
    if (sessionId) return void bindings.set(hash, undefined)
    bindings.delete(hash)
    toolChangeStreams.delete(hash)
  }
  const followToolChanges = (onChanged: () => void) => {
    if (isReleased || binding.toolWatch) return
    binding.toolWatch = binding.toolChanges?.watch((tools) => {
      assertUniqueAgentTools(tools)
      binding.tools = tools
      binding.toolRevision = (binding.toolRevision ?? 0) + 1
      onChanged()
      if (bindings.get(hash) !== binding) return
      for (const announce of toolChangeStreams.get(hash) ?? []) announce()
    })
  }
  return { url: endpointUrl, authorization: `Bearer ${token}`, followToolChanges, release }
}

export function runToolBindingFor(token: string): RunToolBinding | undefined {
  return bindings.get(tokenHash(token))
}

export function isRunToolToken(token: string): boolean {
  return bindings.has(tokenHash(token))
}

// Codex opens the GET stream only when the server gives a session id. Requests stay stateless, so the id needs no lookup.
export function toolChangeSessionId(token: string): string | null {
  const hash = tokenHash(token)
  return toolChangeStreams.has(hash) ? hash.slice(0, 32) : null
}

export async function openToolChangeStream(request: Request, token: string): Promise<Response> {
  const hash = tokenHash(token)
  const server = runToolServer(bindings.get(hash), true)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined })
  await server.connect(transport)
  const response = await transport.handleRequest(request)
  if (!response.ok) {
    void server.close()
    return response
  }
  const announce = () => void server.sendToolListChanged().catch(() => undefined)
  const streams = toolChangeStreams.get(hash)
  streams?.add(announce)
  request.signal.addEventListener('abort', () => {
    streams?.delete(announce)
    void server.close()
  }, { once: true })
  if (bindings.get(hash)?.toolRevision) announce()
  return response
}

const TOOL_USE_ID_META_KEY = 'claudecode/toolUseId'
const callMetaSchema = z.object({ [TOOL_USE_ID_META_KEY]: z.string().min(1).optional() })

export function callToolUseId(meta: CallToolRequest['params']['_meta']): string | undefined {
  const parsed = callMetaSchema.safeParse(meta)
  return parsed.success ? parsed.data[TOOL_USE_ID_META_KEY] : undefined
}

const structuredResult = z.record(z.string(), z.json())

export function mcpToolResult(result: AgentToolResult): CallToolResult {
  const response: CallToolResult = { content: [{ type: 'text', text: result.text }] }
  for (const image of result.images ?? []) response.content.push({ type: 'image', data: image.data, mimeType: image.mimeType })
  if (!result.ok) response.isError = true
  if (result.ok && result.format === 'json') {
    const structured = structuredResult.safeParse(JSON.parse(result.text))
    if (structured.success) response.structuredContent = structured.data
  }
  return response
}

function listedTool(agentTool: AgentTool, annotations?: Tool['annotations'], description = agentTool.description): Tool {
  const listed = {
    name: agentTool.name,
    description,
    inputSchema: { ...advertisedInputSchema(agentTool), type: 'object' as const },
    ...(annotations ? { annotations } : {}),
  }
  return ToolSchema.parse(agentTool.alwaysLoad ? { ...listed, _meta: { 'anthropic/alwaysLoad': true } } : listed)
}

function refused(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] }
}

async function invokeRunTool(
  binding: RunToolBinding,
  agentTool: AgentTool,
  input: ToolArguments,
  request: CallToolRequest,
  { mcpReq }: ServerContext,
): Promise<CallToolResult> {
  const toolUseId = callToolUseId(request.params._meta) ?? await binding.toolUseIdOf?.(agentTool.name, input)
  if (agentTool.requiresApproval) {
    if (binding.permissionMode() === 'plan') return refused(`Cannot run ${agentTool.name} in plan mode. Exit plan mode to apply changes.`)
    if (!await binding.approve(agentTool, input, toolUseId)) return refused(`The user declined ${agentTool.name}.`)
  }
  const { toolRevision } = binding
  try {
    return mcpToolResult(await executeAgentTool(agentTool, input ?? {}, {
      ...binding.context,
      abortSignal: AbortSignal.any([binding.context.abortSignal, mcpReq.signal]),
      parentToolUseId: () => toolUseId,
    }))
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error))
  } finally {
    // A call can make its server advertise more tools. Announced before the result, they are in the model's next step.
    await binding.toolWatch?.settledAfter(agentTool.name)
    if (binding.toolRevision !== toolRevision) await mcpReq.notify({ method: 'notifications/tools/list_changed' }).catch(() => undefined)
  }
}

export function runToolServer(binding: RunToolBinding | undefined, announcesChanges = !!binding?.toolChanges): Server {
  const server = new Server({ name: 'solus', version: '1.0.0' }, { capabilities: { tools: announcesChanges ? { listChanged: true } : {} } })
  server.setRequestHandler('tools/list', () => {
    if (!binding) return { tools: [] }
    const enabled = enabledAgentTools(binding.tools)
    return { tools: binding.deferProxy ? listedProxyTools(enabled, listedTool) : enabled.map((tool) => listedTool(tool)) }
  })
  server.setRequestHandler('tools/call', async (request, extra): Promise<CallToolResult> => {
    if (!binding) return refused('This run has ended.')
    if (binding.deferProxy && request.params.name === TOOL_SEARCH) {
      const query = parseToolSearchQuery(request.params.arguments)
      if (query === null) return refused('tool_search requires a string `query` argument.')
      const tools = searchDeferredTools(enabledAgentTools(binding.tools), query)
      return { content: [{ type: 'text', text: JSON.stringify({ tools }) }] }
    }
    if (binding.deferProxy && request.params.name === TOOL_CALL) {
      const parsed = parseToolCallProxy(request.params.arguments)
      if (!parsed.ok) return refused(parsed.error)
      const target = enabledAgentTools(binding.tools).find((candidate) => candidate.name === parsed.name)
      if (!target) return refused(`Unknown tool: ${parsed.name}`)
      return invokeRunTool(binding, target, parsed.arguments, request, extra)
    }
    const agentTool = binding.tools.find((candidate) => candidate.name === request.params.name)
    if (!agentTool) return refused(`Unknown tool: ${request.params.name}`)
    return invokeRunTool(binding, agentTool, request.params.arguments, request, extra)
  })
  return server
}

export interface AppCaller {
  grantId: string
  access: AppAccess
  actor: Actor
  signal: AbortSignal
}

async function appTools(access: AppAccess): Promise<AgentTool[]> {
  const { solusToolbox } = await import('./solus-toolbox')
  return enabledAgentTools(Object.values(solusToolbox).flatMap((group) => Object.values(group))).filter((tool) => !appToolRefusal(tool, access))
}

const APP_OPERATIONS_PROXY = {
  search: 'Find the operations of the apps that live in Solus on this host, then run one with tool_call. Search by app name, operation name, or purpose; an empty query lists them. Each result has its input schema.',
  query: 'App name, operation name, or keywords. Empty lists the operations.',
  call: 'Run an app operation by its exact name from tool_search, such as `notes__add`. A read-only connection runs queries only.',
}

async function appOperationTools(app: AppCaller, solusTools: readonly AgentTool[]): Promise<AppOperationTool[]> {
  const { appOperationAgentTools } = await import('./app-tools')
  return appOperationAgentTools(app.actor, new Set([...solusTools.map((tool) => tool.name), TOOL_SEARCH, TOOL_CALL]), { instructionTools: true })
}

async function listsAppOperations(app: AppCaller): Promise<boolean> {
  const { hostRunsAppsFor } = await import('./app-tools')
  return hostRunsAppsFor(app.actor)
}

type OutsideAppCall = { agentTool: AgentTool; input: NonNullable<ToolArguments> } | { refusal: string }

function appOperationCall(operations: readonly AppOperationTool[], args: ToolArguments, access: AppAccess): OutsideAppCall {
  const parsed = parseToolCallProxy(args)
  if (!parsed.ok) return { refusal: parsed.error }
  const operation = operations.find((candidate) => candidate.name === parsed.name)
  if (!operation) return { refusal: `Unknown app operation: ${parsed.name}. Find it with tool_search.` }
  const refusal = appOperationRefusal(operation.name, operation.operationKind, operation.requiresApproval === true, access)
  return refusal ? { refusal } : { agentTool: operation, input: parsed.arguments }
}

function solusToolCall(tools: readonly AgentTool[], name: string, args: ToolArguments, access: AppAccess): OutsideAppCall {
  const currentName = solusToolCallName(name)
  const agentTool = tools.find((candidate) => candidate.name === currentName)
  if (!agentTool) return { refusal: appToolRefusal({ name: currentName, requiresApproval: false }, access) ?? `Unknown tool: ${name}` }
  return { agentTool, input: args ?? {} }
}

export async function appToolServer(app: AppCaller): Promise<Server> {
  const server = new Server({ name: 'solus', version: '1.0.0' }, { capabilities: { tools: {} } })
  const tools = await appTools(app.access)
  let operations: Promise<AppOperationTool[]> | null = null
  const appOperations = () => operations ??= appOperationTools(app, tools)
  server.setRequestHandler('tools/list', async () => ({
    tools: [
      ...tools.map((tool) => listedTool(tool, appToolHints(tool.name), tool.outsideAppDescription)),
      ...await listsAppOperations(app) ? proxyTools(APP_OPERATIONS_PROXY) : [],
    ],
  }))
  server.setRequestHandler('tools/call', async (request, extra): Promise<CallToolResult> => {
    if (request.params.name === TOOL_SEARCH) {
      const query = parseToolSearchQuery(request.params.arguments)
      if (query === null) return refused('tool_search requires a string `query` argument.')
      return { content: [{ type: 'text', text: JSON.stringify({ tools: searchDeferredTools(await appOperations(), query) }) }] }
    }
    const call = request.params.name === TOOL_CALL
      ? appOperationCall(await appOperations(), request.params.arguments, app.access)
      : solusToolCall(tools, request.params.name, request.params.arguments, app.access)
    if ('refusal' in call) return refused(call.refusal)
    const { agentTool, input } = call
    const denied = await toolAccessRefusal(agentTool, input, undefined, app.actor.principal)
    if (denied) return refused(denied)
    const context: AgentToolContext = {
      provider: 'claude-code',
      cwd: resolveHomePath('~'),
      sessionId: () => undefined,
      requesterKey: () => clientRequesterKey(app.grantId),
      abortSignal: AbortSignal.any([app.signal, extra.mcpReq.signal]),
      parentToolUseId: () => undefined,
      emit: () => {},
    }
    try {
      return mcpToolResult(await withActorScope(app.actor, () => withWorkspaceToolAuthority(app.actor.principal, () => executeAgentTool(agentTool, input, context))))
    } catch (error) {
      return refused(error instanceof Error ? error.message : String(error))
    }
  })
  return server
}
