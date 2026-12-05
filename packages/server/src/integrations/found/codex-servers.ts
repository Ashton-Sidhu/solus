import { join } from 'node:path'
import { z } from 'zod'
import type { FoundPlace } from '@solus/contracts/integration-types'
import { invalidEntry, stdioEntry, urlEntry, type ConfigEntry, type NamedValue } from './config-entry'


const MAX_SERVERS_PER_LAYER = 200

const valueSchema = z.union([z.string(), z.number().transform(String)])

export const codexMcpServerSchema = z.object({
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), valueSchema).optional(),
  env_vars: z.array(z.union([z.string(), z.object({ name: z.string() }).transform((item) => item.name)])).optional(),
  cwd: z.string().optional(),
  url: z.string().optional(),
  http_headers: z.record(z.string(), valueSchema).optional(),
  env_http_headers: z.record(z.string(), z.string()).optional(),
  bearer_token_env_var: z.string().optional(),
  enabled: z.boolean().optional(),
})
type CodexEntry = z.infer<typeof codexMcpServerSchema>

const codexLayerSchema = z.object({
  name: z.union([
    z.object({ type: z.literal('user'), file: z.string().min(1) }),
    z.object({ type: z.literal('project'), dotCodexFolder: z.string().min(1) }),
    z.object({ type: z.string() }),
  ]),
  config: z.object({
    mcp_servers: z.record(z.string(), codexMcpServerSchema.nullable().catch(null)).optional().catch(undefined),
  }).catch({ mcp_servers: undefined }),
  disabledReason: z.string().nullable().optional(),
})

export function codexServers(layers: unknown[], displayPath: (path: string) => string): Array<{ scope: 'user' | 'project'; path: string; entries: ConfigEntry[] }> {
  const read: Array<{ scope: 'user' | 'project'; path: string; entries: ConfigEntry[] }> = []
  for (const raw of layers) {
    const layer = codexLayerSchema.safeParse(raw)
    if (!layer.success || layer.data.disabledReason) continue
    const name = layer.data.name
    const where = 'file' in name ? { scope: 'user' as const, file: name.file } : 'dotCodexFolder' in name ? { scope: 'project' as const, file: join(name.dotCodexFolder, 'config.toml') } : null
    if (!where) continue
    const path = displayPath(where.file)
    const servers = Object.entries(layer.data.config.mcp_servers ?? {}).slice(0, MAX_SERVERS_PER_LAYER)
    read.push({
      scope: where.scope,
      path,
      entries: servers.map(([serverName, entry]) => {
        const place: FoundPlace = { kind: 'file', file: 'codex-config', scope: where.scope, path, filePath: where.file, name: serverName, ...(entry?.enabled === false && { turnedOff: true }) }
        return entry ? codexEntry(place, entry) : invalidEntry(place)
      }),
    })
  }
  return read
}

function codexEntry(place: FoundPlace, entry: CodexEntry): ConfigEntry {
  if (entry.command !== undefined) {
    const env: NamedValue[] = Object.entries(entry.env ?? {})
    const names = new Set(env.map(([name]) => name))
    for (const name of entry.env_vars ?? []) if (!names.has(name)) env.push([name, `\${${name}}`])
    return stdioEntry(place, { command: entry.command, args: entry.args ?? [], env, cwd: entry.cwd })
  }
  if (entry.url !== undefined) {
    const headers: NamedValue[] = Object.entries(entry.http_headers ?? {})
    for (const [name, variable] of Object.entries(entry.env_http_headers ?? {})) headers.push([name, `\${${variable}}`])
    if (entry.bearer_token_env_var !== undefined) headers.push(['Authorization', `Bearer \${${entry.bearer_token_env_var}}`])
    return urlEntry(place, 'http', { url: entry.url, headers: dedupeHeaders(headers) })
  }
  return invalidEntry(place)
}

function dedupeHeaders(headers: NamedValue[]): NamedValue[] {
  const seen = new Set<string>()
  return headers.filter(([name]) => {
    const key = name.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
