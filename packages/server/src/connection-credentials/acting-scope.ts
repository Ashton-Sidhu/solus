import { AsyncLocalStorage } from 'node:async_hooks'
import { useActingLaunch } from '../cli-env'
import { createLogger } from '../logger'
import type { ActingIdentity } from '../execution/seats/acting-identity'

const log = createLogger('main', 'acting-scope')

export interface ActingScope {
  readonly identity: ActingIdentity
  readonly personKey: string | null
}

export const NO_ACTING_SCOPE_CODE = 'NO_ACTING_SCOPE'

export class NoActingScopeError extends Error {
  readonly code = NO_ACTING_SCOPE_CODE

  constructor(what: string) {
    super(`Solus started ${what} with no acting identity. This is a bug: report it with the server log.`)
    this.name = 'NoActingScopeError'
  }
}

const storage = new AsyncLocalStorage<ActingScope>()

export function withActingScope<T>(scope: ActingScope, fn: () => T): T {
  return storage.run(scope, fn)
}

let defaultScopeForTests: ActingScope | null = null

export function useDefaultActingScopeForTests(scope: ActingScope | null): void {
  defaultScopeForTests = scope
}

export interface ActingScopeSource {
  scopeForUser(userKey: string | null): ActingScope
}

let source: ActingScopeSource | null = null

export function useActingScopeSource(next: ActingScopeSource | null): void {
  source = next
}

export function withUserScope<T>(userKey: string | null, fn: () => T): T {
  if (!source) throw new Error('Acting identities are not installed on this server.')
  return withActingScope(source.scopeForUser(userKey), fn)
}

export function captureActingScope(): ActingScope | null {
  return storage.getStore() ?? defaultScopeForTests
}

export function requireActingScope(what: string): ActingScope {
  const scope = storage.getStore() ?? defaultScopeForTests
  if (scope) return scope
  const error = new NoActingScopeError(what)
  log.error('acting_scope_missing', { what, stack: error.stack })
  throw error
}

export function currentIdentity(what = 'a process'): ActingIdentity {
  return requireActingScope(what).identity
}

export function currentPersonKey(): string | null {
  return requireActingScope('an MCP connection read').personKey
}

export function requirePersonKey(): string {
  const personKey = currentPersonKey()
  if (personKey === null) throw new Error('Only a person connects an MCP server.')
  return personKey
}

useActingLaunch((extraEnv) => currentIdentity().launchOptionsSync(extraEnv))
