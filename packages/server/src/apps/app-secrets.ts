import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { dataDir } from '../platform/paths'
import { secretStore } from '../platform/secrets'
import { vault, type VaultBinding } from '../vault/vault'


/** A typed value, or a vault item and its field. */
export type AppSecretBinding = { value: string } | { item: string; field: string }
export interface AppSecretBindings { [name: string]: AppSecretBinding }
export interface AppSecretValues { [name: string]: string }

const bindingSchema = z.union([
  z.object({ value: z.string() }).strict(),
  z.object({ item: z.string(), field: z.string() }).strict(),
])
// A plain string is a value from before bindings.
const storedSecretsSchema = z.record(z.string(), z.union([z.string().transform((value) => ({ value })), bindingSchema]))

function keyOf(appId: string): string {
  return `app-${appId}`
}

function electronPath(appId: string): string {
  const dir = join(dataDir(), 'app-secrets')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return join(dir, `${appId}.bin`)
}

let source: ((appId: string) => AppSecretValues) | null = null

export function useAppSecretSource(read: ((appId: string) => AppSecretValues) | null): void {
  source = read
}

/** What each declared name is set to, with no vault read: a value or a binding. */
export function readAppSecretBindings(appId: string): AppSecretBindings {
  if (source) return Object.fromEntries(Object.entries(source(appId)).map(([name, value]) => [name, { value }]))
  return secretStore().loadJson(keyOf(appId), electronPath(appId), storedSecretsSchema) ?? {}
}

export class AppSecretUnreadableError extends Error {
  constructor(readonly secret: string, reason: string) {
    super(`The secret ${secret} cannot be read: ${reason}`)
  }
}

const vaultValues = new Map<string, string>()

export function forgetVaultValues(itemIds: string[]): void {
  if (!itemIds.length) return vaultValues.clear()
  for (const key of vaultValues.keys()) if (itemIds.includes(key.split('\u0000')[0])) vaultValues.delete(key)
}

export async function resolveAppSecrets(appId: string, names: string[]): Promise<AppSecretValues> {
  const bindings = readAppSecretBindings(appId)
  const values: AppSecretValues = {}
  for (const name of names) {
    const binding = bindings[name]
    if (!binding) continue
    if ('value' in binding) {
      if (binding.value) values[name] = binding.value
      continue
    }
    const cacheKey = `${binding.item}\u0000${binding.field}`
    const cached = vault().canCacheValues ? vaultValues.get(cacheKey) : undefined
    if (cached !== undefined) {
      values[name] = cached
      continue
    }
    try {
      values[name] = await vault().value(binding.item, binding.field)
      if (vault().canCacheValues) vaultValues.set(cacheKey, values[name])
    } catch (error) {
      throw new AppSecretUnreadableError(name, error instanceof Error ? error.message : String(error))
    }
  }
  return values
}

export function writeAppSecret(appId: string, name: string, binding: AppSecretBinding | null): void {
  if (source) throw new Error('A deployment gets its secrets from its env vars. Set the secret in Solus.')
  const secrets = secretStore().loadJsonToChange(keyOf(appId), electronPath(appId), storedSecretsSchema) ?? {}
  if (binding === null) delete secrets[name]
  else secrets[name] = binding
  if (Object.keys(secrets).length === 0) secretStore().remove(keyOf(appId), electronPath(appId))
  else secretStore().saveJson(keyOf(appId), electronPath(appId), secrets)
}

export function removeAppSecrets(appId: string): void {
  if (source) return
  secretStore().remove(keyOf(appId), electronPath(appId))
}

/** Every binding of these apps to a vault item: the vault's "used by" (§7.1). An app has at most 32 secrets. */
export function appVaultBindings(apps: { id: string; name: string }[]): VaultBinding[] {
  return apps.flatMap((app) => Object.entries(readAppSecretBindings(app.id)).flatMap(([secret, binding]) =>
    'item' in binding ? [{ itemId: binding.item, appId: app.id, appName: app.name, secret, field: binding.field }] : []))
}

/** The apps that bind any of these items: the ones a change of the items reloads and pushes (§8.2). */
export function appsBindingItems(apps: { id: string; name: string }[], itemIds: string[]): string[] {
  const changed = new Set(itemIds)
  return [...new Set(appVaultBindings(apps).filter((binding) => changed.has(binding.itemId)).map((binding) => binding.appId))]
}
