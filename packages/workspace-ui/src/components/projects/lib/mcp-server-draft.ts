import { projectMcpServerSchema, type ProjectMcpServer } from '@solus/contracts/shared-projects'

export interface McpServerDraft {
  name: string
  kind: 'url' | 'command'
  target: string
  variables: string
}

export const EMPTY_MCP_SERVER_DRAFT: McpServerDraft = { name: '', kind: 'url', target: '', variables: '' }

function words(text: string): string[] {
  return text.split(/[\s,]+/).map((word) => word.trim()).filter(Boolean)
}

export function mcpServerOf(draft: McpServerDraft, held: readonly ProjectMcpServer[]): { server: ProjectMcpServer } | { problem: string } {
  const name = draft.name.trim()
  if (!name) return { problem: 'Type a name for the server.' }
  if (held.some((server) => server.name.toLowerCase() === name.toLowerCase())) return { problem: 'The project has a server with this name. Type a different name.' }
  const variables = words(draft.variables)
  const [command = '', ...args] = words(draft.target)
  const candidate = draft.kind === 'url'
    ? { kind: 'url', name, url: draft.target.trim(), variables }
    : { kind: 'command', name, command, args, variables }
  const parsed = projectMcpServerSchema.safeParse(candidate)
  if (parsed.success) return { server: parsed.data }
  if (draft.kind === 'url') return { problem: 'Type a full URL, such as https://mcp.example.com/sse. A name and each variable use letters, digits, and _.' }
  return { problem: 'Type a command, such as npx -y @acme/mcp. A name and each variable use letters, digits, and _.' }
}

export function mcpServerDetail(server: ProjectMcpServer): string {
  const target = server.kind === 'url' ? server.url : [server.command, ...server.args].join(' ')
  return server.variables.length > 0 ? `${target} · needs ${server.variables.join(', ')}` : target
}
