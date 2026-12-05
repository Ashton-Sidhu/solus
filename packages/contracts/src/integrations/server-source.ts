import { z } from 'zod'
import type { IntegrationAuthChoice, IntegrationEnvValue } from '../integration-types'
import { commandLineText } from './command-server'

export type ServerSource =
  | { kind: 'empty' }
  | { kind: 'url'; url: string; name?: string; headers: SourceValue[]; clientId?: string }
  | { kind: 'command'; line: string; name?: string; env: SourceValue[]; cwd?: string }
  | { kind: 'invalid'; reason: string }

export interface SourceValue {
  name: string
  value?: string
}

const MAX_SOURCE_LENGTH = 100_000

const valueSchema = z.union([z.string(), z.number().transform(String)])
const valueTableSchema = z.record(z.string(), valueSchema.nullable().catch(null)).optional().catch(undefined)

const entrySchema = z.object({
  command: z.string().optional().catch(undefined),
  args: z.array(z.string().catch('')).optional().catch(undefined),
  env: valueTableSchema,
  cwd: z.string().optional().catch(undefined),
  url: z.string().optional().catch(undefined),
  serverUrl: z.string().optional().catch(undefined),
  headers: valueTableSchema,
  oauth: z.object({ clientId: z.string().optional().catch(undefined) }).optional().catch(undefined),
})
type ServerEntry = z.infer<typeof entrySchema>

const entryTableSchema = z.record(z.string(), entrySchema.nullable().catch(null))
const configSchema = z.object({ mcpServers: entryTableSchema.optional().catch(undefined), servers: entryTableSchema.optional().catch(undefined) })

export function readServerSource(text: string): ServerSource {
  const trimmed = text.trim()
  if (!trimmed) return { kind: 'empty' }
  if (trimmed.length > MAX_SOURCE_LENGTH) return { kind: 'invalid', reason: 'This is too long for one server.' }
  if (trimmed.startsWith('{')) return readJson(trimmed)
  if (/^"[^"]+"\s*:\s*\{/.test(trimmed)) return readJson(`{${trimmed.replace(/,\s*$/, '')}}`)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return { kind: 'url', url: trimmed, headers: [] }
  const lower = trimmed.toLowerCase()
  if ('https://'.startsWith(lower) || 'http://'.startsWith(lower)) return { kind: 'empty' }
  return { kind: 'command', line: trimmed, env: [] }
}

function readJson(text: string): ServerSource {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { kind: 'invalid', reason: 'This is not valid JSON. Paste the whole block, with its braces.' }
  }
  const single = serverEntry(value)
  if (single) return entrySource(single)
  const table = entryTableSchema.safeParse(value)
  if (!table.success) return { kind: 'invalid', reason: 'This JSON is not a server.' }
  const config = configSchema.parse(value)
  const named = Object.entries(config.mcpServers ?? config.servers ?? table.data)
    .filter((pair): pair is [string, ServerEntry] => pair[1] !== null && namesServer(pair[1]))
  const [first, ...others] = named
  if (!first) return { kind: 'invalid', reason: 'This JSON names no server with a command or a URL.' }
  if (others.length > 0) return { kind: 'invalid', reason: `This JSON has ${named.length} servers. Paste one at a time.` }
  const [name, entry] = first
  const source = entrySource(entry)
  return source.kind === 'url' || source.kind === 'command' ? { ...source, name } : source
}

function serverEntry(value: unknown): ServerEntry | null {
  const parsed = entrySchema.safeParse(value)
  return parsed.success && namesServer(parsed.data) ? parsed.data : null
}

function namesServer(entry: ServerEntry): boolean {
  return entry.command !== undefined || entry.url !== undefined || entry.serverUrl !== undefined
}

function entrySource(entry: ServerEntry): ServerSource {
  const url = entry.url ?? entry.serverUrl
  const command = entry.command?.trim()
  if (command) {
    const source: ServerSource = { kind: 'command', line: commandLineText({ command, args: entry.args ?? [] }), env: valuesOf(entry.env) }
    const cwd = entry.cwd?.trim()
    if (cwd) source.cwd = cwd
    return source
  }
  if (url !== undefined) {
    if (!/^https?:\/\//i.test(url.trim())) return { kind: 'invalid', reason: 'The server’s URL is not an http or https address.' }
    const source: ServerSource = { kind: 'url', url: url.trim(), headers: valuesOf(entry.headers) }
    const clientId = plain(entry.oauth?.clientId)
    if (clientId) source.clientId = clientId
    return source
  }
  return { kind: 'invalid', reason: 'This server has no command or URL.' }
}

function valuesOf(table: ServerEntry['env']): SourceValue[] {
  return Object.entries(table ?? {}).map(([name, value]) => {
    const text = plain(value ?? undefined)
    return text === undefined ? { name } : { name, value: text }
  })
}

function plain(value: string | undefined): string | undefined {
  return value?.trim() && !value.includes('${') ? value.trim() : undefined
}

export function urlSourceAdd(source: Extract<ServerSource, { kind: 'url' }>): { auth?: IntegrationAuthChoice; values: IntegrationEnvValue[] } {
  if (source.headers.length > 0) {
    return {
      auth: { kind: 'headers', names: source.headers.map((header) => header.name) },
      values: source.headers.flatMap((header) => (header.value ? [{ name: header.name, value: header.value }] : [])),
    }
  }
  return source.clientId ? { auth: { kind: 'automatic', client: { clientId: source.clientId } }, values: [] } : { values: [] }
}
