import type { IntegrationEnvValue } from '@solus/contracts/integration-types'
import { SdkError, SdkHttpError, type Transport } from '@modelcontextprotocol/client'
import { z } from 'zod'
import { readLoginShellVariables } from '../cli-env'

export type HostCredentialReference = [name: string, template: string]

const REFERENCE = /\$\{(?:env:([A-Za-z_][A-Za-z0-9_]*)|([A-Za-z_][A-Za-z0-9_]*)(?::-([^{}]*))?)\}/g

/** A supported template has at least one reference and no other expansion syntax. */
export function isHostCredentialTemplate(value: string): boolean {
  return value.includes('${') && !value.replace(REFERENCE, '').includes('${')
}

export async function resolveHostCredentials(references: HostCredentialReference[], env?: NodeJS.ProcessEnv) {
  const environment = env ?? process.env
  const names = new Set(references.flatMap(([, template]) => [...template.matchAll(REFERENCE)].map((match) => (match[1] ?? match[2])!)))
  const shell = env ? new Map<string, string>() : await readLoginShellVariables([...names].filter((name) => !Object.hasOwn(environment, name)))
  const missing = new Set<string>()
  const secrets = new Set<string>()
  const values: IntegrationEnvValue[] = references.map(([name, template]) => ({
    name,
    value: template.replace(REFERENCE, (_match, prefixed: string | undefined, plain: string | undefined, fallback: string | undefined) => {
      const variable = (prefixed ?? plain)!
      const current = Object.hasOwn(environment, variable) ? environment[variable] : shell.get(variable)
      if (current) secrets.add(current)
      if (fallback !== undefined && !current) return fallback
      if (current !== undefined) return current
      missing.add(variable)
      return ''
    }),
  }))
  if (missing.size) throw new Error(`Set ${[...missing].join(', ')} in the environment of the Solus host that runs this MCP server.`)
  for (const { value } of values) if (value) secrets.add(value)
  const longestFirst = [...secrets].sort((a, b) => b.length - a.length)
  const pattern = longestFirst.length ? new RegExp(longestFirst.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null
  return { values, redact: (text: string) => pattern ? text.replace(pattern, '[redacted]') : text }
}

/** Filter credential echoes before the SDK publishes server messages or errors. */
export function protectHostCredentials(transport: Transport, redact?: (text: string) => string): void {
  if (!redact) return
  const redactCredential = redact
  const text = z.string()
  const json = z.json()
  function scrub(value: z.infer<typeof json>): z.infer<typeof json> {
    const string = text.safeParse(value)
    if (string.success) return redactCredential(string.data)
    if (Array.isArray(value)) return value.map(scrub)
    if (value && Object(value) === value) return Object.fromEntries(Object.entries(value).map(([key, field]) => [redactCredential(key), scrub(field)]))
    return value
  }
  function safeError(error: Error): Error {
    const message = redactCredential(error.message)
    if (error instanceof SdkHttpError) return new SdkHttpError(error.code, message, { status: error.status })
    if (error instanceof SdkError) return new SdkError(error.code, message)
    const safe = new Error(message)
    if ('code' in error && (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'ENOTDIR')) Object.assign(safe, { code: error.code })
    return safe
  }
  let onmessage: Transport['onmessage']
  let onerror: Transport['onerror']
  const received = new WeakSet<Parameters<NonNullable<Transport['onmessage']>>[0]>()
  Object.defineProperties(transport, {
    onmessage: {
      get: () => {
        const callback = onmessage
        if (!callback) return undefined
        return (...[message, extra]: Parameters<NonNullable<Transport['onmessage']>>) => {
          if (!received.has(message)) {
            received.add(message)
            for (const [key, value] of Object.entries(message)) {
              if (key !== 'params' && key !== 'result' && key !== 'error') continue
              const parsed = json.safeParse(value)
              if (parsed.success) Reflect.set(message, key, scrub(parsed.data))
            }
          }
          callback(message, extra)
        }
      },
      set: (callback: Transport['onmessage']) => { onmessage = callback },
    },
    onerror: {
      get: () => {
        const callback = onerror
        return callback && ((error: Error) => callback(safeError(error)))
      },
      set: (callback: Transport['onerror']) => { onerror = callback },
    },
  })
  function guard<Args extends unknown[]>(method: (...args: Args) => Promise<void>) {
    return async (...args: Args): Promise<void> => {
      try {
        await method(...args)
      } catch (error) {
        throw safeError(error instanceof Error ? error : new Error(String(error)))
      }
    }
  }
  transport.start = guard(transport.start.bind(transport))
  transport.send = guard(transport.send.bind(transport))
  transport.close = guard(transport.close.bind(transport))
}
