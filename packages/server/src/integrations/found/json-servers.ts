import { z } from 'zod'
import type { ConfigFileKind, FoundPlace } from '@solus/contracts/integration-types'
import { invalidEntry, stdioEntry, urlEntry, type ConfigEntry } from './config-entry'


const MAX_SERVERS_PER_TABLE = 200
const MAX_NAME_LENGTH = 200

const TYPE_NEEDED_FOR_URL = new Set<ConfigFileKind>(['mcp-json', 'claude-json'])

const valueSchema = z.union([z.string(), z.number().transform(String)])

const jsonEntrySchema = z.object({
  type: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), valueSchema).optional(),
  cwd: z.string().optional(),
  url: z.string().optional(),
  serverUrl: z.string().optional(),
  headers: z.record(z.string(), valueSchema).optional(),
  oauth: z.object({ clientId: z.string().optional() }).optional().catch(undefined),
})
type JsonEntry = z.infer<typeof jsonEntrySchema>

const serverTableSchema = z.record(z.string(), jsonEntrySchema.nullable().catch(null)).optional().catch(undefined)
type ServerTable = z.infer<typeof serverTableSchema>

const jsonConfigSchema = z.object({
  mcpServers: serverTableSchema,
  servers: serverTableSchema,
  projects: z.record(z.string(), z.object({
    mcpServers: serverTableSchema,
    disabledMcpServers: z.array(z.string()).optional().catch(undefined),
    disabledMcpjsonServers: z.array(z.string()).optional().catch(undefined),
  }).catch({ mcpServers: undefined })).optional().catch(undefined),
})
export type JsonConfig = z.infer<typeof jsonConfigSchema>

export function parseJsonConfig(text: string): { ok: true; config: JsonConfig } | { ok: false; problem: string } {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, problem: 'It is not valid JSON.' }
  }
  const parsed = jsonConfigSchema.safeParse(value)
  return parsed.success ? { ok: true, config: parsed.data } : { ok: false, problem: 'It is not a JSON object.' }
}

export function serverTableOf(config: JsonConfig, file: ConfigFileKind): ServerTable {
  return file === 'vscode' ? config.servers : config.mcpServers
}

export function jsonServers(table: ServerTable, place: Omit<FoundPlace, 'name'>): ConfigEntry[] {
  return Object.entries(table ?? {})
    .slice(0, MAX_SERVERS_PER_TABLE)
    .filter(([name]) => name.trim().length > 0 && name.length <= MAX_NAME_LENGTH)
    .map(([name, entry]) => (entry ? jsonEntry({ ...place, name }, entry) : invalidEntry({ ...place, name })))
}

function jsonEntry(place: FoundPlace, entry: JsonEntry): ConfigEntry {
  const { type, command } = entry
  const url = entry.url ?? (place.file === 'antigravity-config' ? entry.serverUrl : undefined)
  if (type === 'sse') return url === undefined ? invalidEntry(place) : urlEntry(place, 'sse', { url, headers: [] })
  if (command !== undefined && (type === 'stdio' || type === undefined)) {
    return stdioEntry(place, { command, args: entry.args ?? [], env: Object.entries(entry.env ?? {}), cwd: entry.cwd })
  }
  if (url !== undefined && (type === 'http' || type === 'streamable-http' || (type === undefined && !TYPE_NEEDED_FOR_URL.has(place.file)))) {
    return urlEntry(place, 'http', { url, headers: Object.entries(entry.headers ?? {}), clientId: entry.oauth?.clientId })
  }
  return invalidEntry(place)
}
