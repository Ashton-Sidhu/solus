import type { Integration, IntegrationCliSkip } from '@solus/contracts/integration-types'


export type McpServerAddress =
  | { kind: 'url'; url: string }
  | { kind: 'command'; command: string; args: readonly string[] }

export interface CliSkip {
  integrationId: string
  address: McpServerAddress
}

export interface AppliedCliSkip {
  integrationId: string
  serverName?: string
  scope?: IntegrationCliSkip['scope']
}

export type CliSkipProvider = IntegrationCliSkip['provider']

export interface RunCliSkip {
  servers: CliSkip[]
  all: boolean
  report(provider: CliSkipProvider, applied: AppliedCliSkip[]): void
}

export function comparableServerUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  parsed.hash = ''
  parsed.pathname = parsed.pathname.replace(/\/+$/, '')
  return parsed.href
}

export function sameServerAddress(a: McpServerAddress, b: McpServerAddress): boolean {
  if (a.kind === 'url' && b.kind === 'url') {
    const left = comparableServerUrl(a.url)
    return left !== null && left === comparableServerUrl(b.url)
  }
  if (a.kind === 'command' && b.kind === 'command') {
    return a.command === b.command && a.args.length === b.args.length && a.args.every((arg, index) => arg === b.args[index])
  }
  return false
}

export function cliSkipOf(integration: Pick<Integration, 'id' | 'kind' | 'url' | 'launch'>): CliSkip | null {
  if (integration.kind === 'mcp') return { integrationId: integration.id, address: { kind: 'url', url: integration.url } }
  if (integration.kind === 'stdio' && integration.launch) {
    return { integrationId: integration.id, address: { kind: 'command', command: integration.launch.command, args: integration.launch.args } }
  }
  return null
}

const NO_SKIPS: readonly IntegrationCliSkip[] = []

export class CliSkipLog {
  private readonly entries = new Map<string, Map<CliSkipProvider, IntegrationCliSkip[]>>()
  private readonly listeners: Array<(integrationId: string) => void> = []

  record(personKey: string | null, provider: CliSkipProvider, integrationIds: readonly string[], applied: readonly AppliedCliSkip[]): void {
    for (const integrationId of integrationIds) {
      const key = entryKey(personKey, integrationId)
      const copies = applied.filter((skip) => skip.integrationId === integrationId).map(({ serverName, scope }): IntegrationCliSkip => {
        const entry: IntegrationCliSkip = { provider }
        if (serverName) entry.serverName = serverName
        if (scope) entry.scope = scope
        return entry
      })
      const byProvider = this.entries.get(key) ?? new Map<CliSkipProvider, IntegrationCliSkip[]>()
      const previous = byProvider.get(provider) ?? NO_SKIPS
      if (JSON.stringify(previous) === JSON.stringify(copies)) continue
      if (copies.length) byProvider.set(provider, copies)
      else byProvider.delete(provider)
      if (byProvider.size) this.entries.set(key, byProvider)
      else this.entries.delete(key)
      this.notify(integrationId)
    }
  }

  for(integrationId: string, personKey: string | null): IntegrationCliSkip[] {
    const byProvider = this.entries.get(entryKey(personKey, integrationId))
    if (!byProvider) return []
    return [...(byProvider.get('claude-code') ?? NO_SKIPS), ...(byProvider.get('codex') ?? NO_SKIPS)]
  }

  forget(integrationId: string): void {
    let dropped = false
    for (const key of this.entries.keys()) {
      if (key.endsWith(`\u0000${integrationId}`)) {
        this.entries.delete(key)
        dropped = true
      }
    }
    if (dropped) this.notify(integrationId)
  }

  onChanged(listener: (integrationId: string) => void): void {
    this.listeners.push(listener)
  }

  private notify(integrationId: string): void {
    for (const listener of this.listeners) listener(integrationId)
  }
}

function entryKey(personKey: string | null, integrationId: string): string {
  return `${personKey ?? ''}\u0000${integrationId}`
}

export const cliSkipLog = new CliSkipLog()
