import { isAbsoluteHostPath } from '@solus/contracts/host-path'
import { integrationEnvNameSchema, integrationLaunchSchema, integrationOAuthClientInputSchema, type FoundPlace, type FoundTransport } from '@solus/contracts/integration-types'

import { isHostCredentialTemplate, type HostCredentialReference } from '../host-credentials'

export interface ConfigEntry {
  place: FoundPlace
  transport: FoundTransport | null
  expands: boolean
  valuesInFile: string[]
  secrets: EntrySecrets
  hostReferences?: HostCredentialReference[]
  oauthClientId?: string
}

export interface EntrySecrets {
  env: Map<string, string>
  authorization?: string
}

export const NO_SECRETS: EntrySecrets = { env: new Map() }

export type NamedValue = [name: string, value: string | undefined]

const MAX_ENV_NAMES = 64

export function expands(text: string): boolean {
  return text.includes('${')
}

function plainValue(value: string | undefined): string | null {
  return value !== undefined && !expands(value) ? value : null
}

export function invalidEntry(place: FoundPlace): ConfigEntry {
  return { place, transport: null, expands: false, valuesInFile: [], secrets: NO_SECRETS }
}

export interface StdioFields {
  command: string
  args: string[]
  env: NamedValue[]
  cwd?: string
}

export function stdioEntry(place: FoundPlace, fields: StdioFields): ConfigEntry {
  const launch = integrationLaunchSchema.safeParse({ command: fields.command, args: fields.args, cwd: fields.cwd || undefined })
  if (!launch.success) return invalidEntry(place)
  const names = fields.env.map(([name]) => name)
  if (names.length > MAX_ENV_NAMES || new Set(names).size !== names.length || !names.every((name) => integrationEnvNameSchema.safeParse(name).success)) return invalidEntry(place)
  const { command, cwd } = launch.data
  if (cwd !== undefined && !expands(cwd) && !cwd.startsWith('~') && !isAbsoluteHostPath(cwd)) return invalidEntry(place)
  const env = new Map<string, string>()
  const hostReferences: HostCredentialReference[] = []
  for (const [name, value] of fields.env) {
    const plain = plainValue(value)
    if (plain !== null) env.set(name, plain)
    else if (value !== undefined && isHostCredentialTemplate(value)) hostReferences.push([name, value])
  }
  const transport: FoundTransport = { kind: 'stdio', command, args: launch.data.args, envNames: names }
  if (cwd !== undefined) transport.cwd = cwd
  return {
    place,
    transport,
    expands: [command, ...launch.data.args, cwd ?? ''].some(expands),
    valuesInFile: [...env.keys()],
    secrets: { env },
    hostReferences,
  }
}

export interface UrlFields {
  url: string
  headers: NamedValue[]
  clientId?: string
}

export function urlEntry(place: FoundPlace, kind: 'http' | 'sse', fields: UrlFields): ConfigEntry {
  const url = fields.url.trim()
  if (url.length > 4096) return invalidEntry(place)
  const headerNames = fields.headers.map(([name]) => name)
  if (expands(url)) {
    const transport: FoundTransport = kind === 'sse' ? { kind, url } : { kind, url, headerNames }
    return { place, transport, expands: true, valuesInFile: [], secrets: NO_SECRETS }
  }
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return invalidEntry(place)
  if (kind === 'sse') return { place, transport: { kind: 'sse', url }, expands: false, valuesInFile: [], secrets: NO_SECRETS }
  const authorization = plainValue(fields.headers.find(([name]) => name.toLowerCase() === 'authorization')?.[1])
  const secrets: EntrySecrets = authorization === null ? NO_SECRETS : { env: new Map(), authorization }
  const hostReferences: HostCredentialReference[] = []
  for (const [name, value] of fields.headers) {
    if (value !== undefined && isHostCredentialTemplate(value)) hostReferences.push([name.toLowerCase(), value])
  }
  const entry: ConfigEntry = { place, transport: { kind: 'http', url, headerNames }, expands: false, valuesInFile: authorization === null ? [] : ['Authorization'], secrets, hostReferences }
  const client = integrationOAuthClientInputSchema.safeParse({ clientId: plainValue(fields.clientId) ?? undefined })
  if (client.success) entry.oauthClientId = client.data.clientId
  return entry
}
