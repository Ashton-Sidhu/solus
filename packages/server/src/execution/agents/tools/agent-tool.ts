import { z } from 'zod'
import { isSolusToolEnabled } from '@solus/contracts/agent-tools'
import { getHostConfig } from '../../../host/settings'
import type { AgentId, NormalizedEvent } from '@solus/contracts/types'
import { downscalePng } from './bounded-png'
import { compactToolSchema } from './compact-tool-schema'
import type { ToolAccess } from './tool-access'

export interface AgentToolResult {
  ok: boolean
  text: string
  format?: 'json'
  images?: AgentToolImage[]
}

export type AgentToolImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export interface AgentToolImage {
  mimeType: AgentToolImageType
  data: string
}

export const MAX_AGENT_TOOL_IMAGE_BYTES = 5 * 1024 * 1024

export function agentToolImage(png: Uint8Array): AgentToolImage | null {
  if (png.byteLength > MAX_AGENT_TOOL_IMAGE_BYTES) return null
  return { mimeType: 'image/png', data: Buffer.from(png).toString('base64') }
}

export const MAX_AGENT_TOOL_IMAGE_EDGE = 1568

export async function agentToolImageFromDataUrl(dataUrl: string): Promise<AgentToolImage | null> {
  const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
  return agentToolImage(await downscalePng(png, MAX_AGENT_TOOL_IMAGE_EDGE))
}

export interface AgentToolContext {
  provider: AgentId
  cwd: string
  sessionId: () => string | undefined
  requesterKey?: () => string | undefined
  abortSignal: AbortSignal
  parentToolUseId: () => string | undefined
  emit: (event: NormalizedEvent) => void
}

type ZodFieldMap = Parameters<typeof z.object>[0]

export interface AgentTool<TFields extends ZodFieldMap = ZodFieldMap> {
  name: string
  description: string
  outsideAppDescription?: string
  inputFields: TFields
  requiresApproval: boolean
  alwaysLoad?: boolean
  passthroughInput?: boolean
  strictInput?: boolean
  hasMcpApp?: boolean
  access?: ToolAccess
  isOffered?: () => boolean
  execute(
    input: z.output<z.ZodObject<TFields>>,
    context: AgentToolContext,
  ): Promise<AgentToolResult>
}

export interface RunToolWatch {
  settledAfter(toolName: string): Promise<void>
  stop(): void
}

export interface RunToolChanges {
  watch(changed: (tools: AgentTool[]) => void): RunToolWatch
}

export function assertUniqueAgentTools(tools: AgentTool[]): void {
  const names = new Set<string>()
  for (const agentTool of tools) {
    if (names.has(agentTool.name)) {
      throw new Error(`Duplicate agent tool name: ${agentTool.name}`)
    }
    names.add(agentTool.name)
  }
}

export async function executeAgentTool<Input>(
  agentTool: AgentTool,
  input: Input,
  context: AgentToolContext,
): Promise<AgentToolResult> {
  if (!isSolusToolEnabled(agentTool.name, getHostConfig().config.solusTools)) {
    return { ok: false, text: `${agentTool.name} is disabled in Settings → Tools on this host.` }
  }
  if (agentTool.isOffered && !agentTool.isOffered()) {
    return { ok: false, text: `${agentTool.name} is not available to you on this host. Sign in to Solus to use it.` }
  }
  const schema = agentTool.passthroughInput ? z.looseObject(agentTool.inputFields ?? {}) : z.object(agentTool.inputFields)
  const parsed = (agentTool.strictInput ? schema.strict() : schema).safeParse(input)
  if (!parsed.success) {
    return { ok: false, text: `Invalid arguments for ${agentTool.name}: ${z.prettifyError(parsed.error)}` }
  }
  return agentTool.execute(parsed.data, context)
}

export function advertisedInputSchema(agentTool: AgentTool): z.core.JSONSchema.JSONSchema {
  if (agentTool.passthroughInput) return { type: 'object', additionalProperties: true }
  return compactToolSchema(agentTool.inputFields)
}

export function enabledAgentTools(tools: AgentTool[]): AgentTool[] {
  const { solusTools } = getHostConfig().config
  return tools.filter((tool) => isSolusToolEnabled(tool.name, solusTools) && tool.isOffered?.() !== false)
}
