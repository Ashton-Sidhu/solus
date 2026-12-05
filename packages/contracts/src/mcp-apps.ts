import { z } from 'zod'

export const MCP_APP_PROTOCOL_VERSION = '2026-01-26'
export const MCP_APP_MAX_HTML_BYTES = 5 * 1024 * 1024
export const MCP_APP_MAX_DATA_BYTES = 1024 * 1024
export const MCP_APP_MAX_MODEL_CONTEXT_CHARS = 8_000

const appResourceUri = z.string().startsWith('ui://').max(4096)

const domains = z
  .array(z.string().max(256).regex(/^(?:https?|wss?):\/\/(?:\*\.)?[a-z0-9.-]+(?::\d+)?$/i))
  .max(32)
  .optional()
  .catch(undefined)

export const mcpAppToolMetadataSchema = z.object({
  ui: z.object({
    resourceUri: appResourceUri.optional(),
    visibility: z.array(z.string()).optional(),
  }).optional(),
  'ui/resourceUri': appResourceUri.optional(),
})

export const mcpAppCspSchema = z.object({
  resourceDomains: domains,
  connectDomains: domains,
  frameDomains: domains,
  baseUriDomains: domains,
})
export type McpAppCsp = z.infer<typeof mcpAppCspSchema>

export const MCP_APP_PERMISSIONS = ['camera', 'microphone', 'geolocation', 'clipboardWrite'] as const
export type McpAppPermission = (typeof MCP_APP_PERMISSIONS)[number]

const requested = z.object({}).optional().catch(undefined)
export const mcpAppPermissionsSchema = z.object({
  camera: requested,
  microphone: requested,
  geolocation: requested,
  clipboardWrite: requested,
})
export type McpAppPermissions = z.infer<typeof mcpAppPermissionsSchema>

const appReferenceFields = {
  title: z.string().max(256),
  tool: z.string().max(256),
  resourceUri: appResourceUri,
  assetId: z.string().min(1),
  toolUseId: z.string().min(1).max(256).optional(),
}

export const mcpAppReferenceSchema = z.union([
  z.object({ integrationId: z.string().min(1), ...appReferenceFields }),
  z.object({ claudeServer: z.string().min(1).max(256), ...appReferenceFields }),
])
export type McpAppReference = z.infer<typeof mcpAppReferenceSchema>

const jsonData = z.string().max(MCP_APP_MAX_DATA_BYTES).refine((value) => {
  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}, 'Invalid app tool data.')

export const mcpAppSnapshotSchema = z.object({
  html: z.string().max(MCP_APP_MAX_HTML_BYTES),
  toolInputJson: jsonData,
  toolResultJson: jsonData,
  csp: mcpAppCspSchema,
  permissions: mcpAppPermissionsSchema.optional(),
  prefersBorder: z.boolean().optional(),
})
export type McpAppSnapshot = z.infer<typeof mcpAppSnapshotSchema>

export const mcpAppRequestSchema = z.object({ sessionId: z.string().min(1), activityId: z.string().min(1) })
export type McpAppRequest = z.infer<typeof mcpAppRequestSchema>

export const mcpAppToolRequestSchema = mcpAppRequestSchema.extend({ name: z.string().min(1).max(256) })
export type McpAppToolRequest = z.infer<typeof mcpAppToolRequestSchema>

export const mcpAppCallRequestSchema = mcpAppToolRequestSchema.extend({
  argumentsJson: z.string().max(MCP_APP_MAX_DATA_BYTES),
  approved: z.boolean(),
})
export type McpAppCallRequest = z.infer<typeof mcpAppCallRequestSchema>

export const mcpAppResourceRequestSchema = mcpAppRequestSchema.extend({ uri: z.string().min(1).max(4096) })
export type McpAppResourceRequest = z.infer<typeof mcpAppResourceRequestSchema>

export const mcpAppModelContextRequestSchema = mcpAppRequestSchema.extend({ text: z.string().max(MCP_APP_MAX_MODEL_CONTEXT_CHARS) })
export type McpAppModelContextRequest = z.infer<typeof mcpAppModelContextRequestSchema>

export const mcpAppLiveRequestSchema = z.object({ sessionId: z.string().min(1), toolName: z.string().min(1).max(256) })
export type McpAppLiveRequest = z.infer<typeof mcpAppLiveRequestSchema>

export interface McpAppLiveDocument extends Omit<McpAppSnapshot, 'toolInputJson' | 'toolResultJson'> {
  title: string
}

export const MCP_APP_CANCEL_REASONS = ['stopped', 'denied', 'timeout', 'failed'] as const
export type McpAppCancelReason = (typeof MCP_APP_CANCEL_REASONS)[number]

export function mcpAppLiveToolName(transcriptToolName: string | undefined): string | null {
  const name = transcriptToolName?.startsWith('mcp__solus__')
    ? transcriptToolName.slice('mcp__solus__'.length)
    : transcriptToolName?.startsWith('solus.') ? transcriptToolName.slice('solus.'.length) : null
  return name && name.indexOf('__') > 0 && name.length <= 256 ? name : null
}

export interface McpAppToolInfo {
  callable: boolean
  readOnly: boolean
  title: string
  refusal?: string
}

export function mcpAppDocument(html: string, csp: McpAppCsp): string {
  const resources = csp.resourceDomains?.join(' ') ?? ''
  const policy = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${resources}`,
    `style-src 'unsafe-inline' ${resources}`,
    `img-src data: blob: ${resources}`,
    `font-src data: ${resources}`,
    `media-src data: blob: ${resources}`,
    `connect-src ${csp.connectDomains?.join(' ') || "'none'"}`,
    `frame-src ${csp.frameDomains?.join(' ') || "'none'"}`,
    "object-src 'none'",
    `base-uri ${csp.baseUriDomains?.join(' ') || "'none'"}`,
    "form-action 'none'",
  ].join('; ')
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"><meta name="color-scheme" content="light dark">${html}`
}
