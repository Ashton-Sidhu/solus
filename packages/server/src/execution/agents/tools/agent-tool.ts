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
  /** The text is a JSON object that MCP adapters can also send as structured content. */
  format?: 'json'
  /** Images the agent sees directly, not as host file paths, in order. Each is
   *  bounded (`MAX_AGENT_TOOL_IMAGE_BYTES`); both provider adapters send them all. */
  images?: AgentToolImage[]
}

/** The image types both providers take in a tool result. */
export type AgentToolImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export interface AgentToolImage {
  mimeType: AgentToolImageType
  /** Base64 of the image bytes. */
  data: string
}

/** Larger images are refused: providers reject oversized tool results. */
export const MAX_AGENT_TOOL_IMAGE_BYTES = 5 * 1024 * 1024

/** A tool-result image, or null when the bytes are too large to send. */
export function agentToolImage(png: Uint8Array): AgentToolImage | null {
  if (png.byteLength > MAX_AGENT_TOOL_IMAGE_BYTES) return null
  return { mimeType: 'image/png', data: Buffer.from(png).toString('base64') }
}

/** The long edge of a browser capture an agent sees. Claude scales a larger
 *  image down to this before it looks, and a provider replays the bytes on
 *  every later request, so more pixels cost history and show nothing. */
export const MAX_AGENT_TOOL_IMAGE_EDGE = 1568

/** The same, from a PNG data URL such as a headless-browser screenshot, scaled
 *  down to `MAX_AGENT_TOOL_IMAGE_EDGE`. Keep the full capture for the user. */
export async function agentToolImageFromDataUrl(dataUrl: string): Promise<AgentToolImage | null> {
  const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
  return agentToolImage(await downscalePng(png, MAX_AGENT_TOOL_IMAGE_EDGE))
}

export interface AgentToolContext {
  provider: AgentId
  cwd: string
  /** The session id: what every record the tool writes names
   *  (docs/plans/session-identity.md). */
  sessionId: () => string | undefined
  /** An outside app's requester key (`client:<grantId>`) when no session calls
   *  (plans/035 §8): the work it starts is keyed by it, and only it reads that work. */
  requesterKey?: () => string | undefined
  abortSignal: AbortSignal
  parentToolUseId: () => string | undefined
  emit: (event: NormalizedEvent) => void
}

type ZodFieldMap = Parameters<typeof z.object>[0]

export interface AgentTool<TFields extends ZodFieldMap = ZodFieldMap> {
  name: string
  description: string
  /** What an outside app reads in place of `description`, for a tool that does
   *  something else with no calling session (plans/035 §7). */
  outsideAppDescription?: string
  inputFields: TFields
  requiresApproval: boolean
  /** Keep this tool's description in every prompt. Both provider adapters defer
   *  other tool descriptions behind tool search, and a tool whose description
   *  carries guidance the agent needs before it decides to call anything —
   *  render_artifact's fence rule, create_work's embed rule — is useless as a
   *  bare name. Tool-specific guidance must be available before that choice. */
  alwaysLoad?: boolean
  /** The input is an object Solus does not describe (an integration tool whose schema did not convert): it reaches `execute` unchanged. */
  passthroughInput?: boolean
  /** Refuse extra input fields before parsing can discard a retired argument. */
  strictInput?: boolean
  /** Who may call a tool that is made for one run (an integration's or an app's). A Solus tool's rule is in `TOOL_ACCESS`. */
  access?: ToolAccess
  /**
   * False when this tool is not for the person of the turn: the catalog leaves it out,
   * and a call is refused (plans/035-cloud-machine-tools.md §7). It reads the person
   * with `workspaceToolAuthority()`, which `credentialScopedAgentTools` sets for the
   * turn, so a tool list with no person does not offer it.
   */
  isOffered?: () => boolean
  execute(
    input: z.output<z.ZodObject<TFields>>,
    context: AgentToolContext,
  ): Promise<AgentToolResult>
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
  // Checked again at the call: the person can sign out during a run.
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

/**
 * The input schema both provider adapters show the model, compact to save
 * context on every turn. `executeAgentTool` still parses a call against the
 * full fields. The input side: a field with a default may be left out.
 */
export function advertisedInputSchema(agentTool: AgentTool): z.core.JSONSchema.JSONSchema {
  // A passthrough tool names no fields, so this is how the model learns it may send any key.
  if (agentTool.passthroughInput) return { type: 'object', additionalProperties: true }
  return compactToolSchema(agentTool.inputFields)
}

/** Apply host choices and the turn's person when a provider builds its tool catalog. Execution rechecks them. */
export function enabledAgentTools(tools: AgentTool[]): AgentTool[] {
  const { solusTools } = getHostConfig().config
  return tools.filter((tool) => isSolusToolEnabled(tool.name, solusTools) && tool.isOffered?.() !== false)
}
