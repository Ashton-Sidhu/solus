import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { dataDir } from '../platform/paths'
import { secretStore } from '../platform/secrets'
import { vault, type VaultBinding } from '../vault/vault'

/**
 * An app's secrets (docs/plans/apps.md §4.4, docs/plans/password-vault.md §7):
 * for each name it declares, a value its owner typed or a binding to a vault
 * item. In the host's secret store, never in a table and never in the app's
 * data: one entry for each app, as a webhook's secrets are
 * (`data/webhooks/webhook-secrets.ts`). Only the app's runner reads a value, and
 * a bound value is read from the vault at the moment the runner starts.
 */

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

/** Where a deployment reads an app's secrets: its env vars, not a secret store (docs/plans/app-deploy.md decision 14). Null on a host. */
let source: ((appId: string) => AppSecretValues) | null = null

/** Installed once at boot by the runtime of a deployment; `null` takes it out again. */
export function useAppSecretSource(read: ((appId: string) => AppSecretValues) | null): void {
  source = read
}

/** What each declared name is set to, with no vault read: a value or a binding. */
export function readAppSecretBindings(appId: string): AppSecretBindings {
  if (source) return Object.fromEntries(Object.entries(source(appId)).map(([name, value]) => [name, { value }]))
  return secretStore().loadJson(keyOf(appId), electronPath(appId), storedSecretsSchema) ?? {}
}

/** A bound secret whose item cannot be read now: the app does not start, and the person sees which secret and why. */
export class AppSecretUnreadableError extends Error {
  constructor(readonly secret: string, reason: string) {
    super(`The secret ${secret} cannot be read: ${reason}`)
  }
}

/**
 * The values read from the vault for apps, by item and field. An app runs on
 * every call, and a linked item is a 1Password read: the value is kept until the
 * vault says the item changed (`forgetVaultValues`).
 */
const vaultValues = new Map<string, string>()

/** Forgets the values of these items; no ids forgets every one (the 1Password state changed). */
export function forgetVaultValues(itemIds: string[]): void {
  if (!itemIds.length) return vaultValues.clear()
  for (const key of vaultValues.keys()) if (itemIds.includes(key.split('\u0000')[0])) vaultValues.delete(key)
}

/** The values of `names` that are set; a bound one is read from the vault, or from the values kept since its last change. */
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
    const cached = vaultValues.get(cacheKey)
    if (cached !== undefined) {
      values[name] = cached
      continue
    }
    try {
      values[name] = await vault().value(binding.item, binding.field)
      vaultValues.set(cacheKey, values[name])
    } catch (error) {
      throw new AppSecretUnreadableError(name, error instanceof Error ? error.message : String(error))
    }
  }
  return values
}

/** Sets one secret to a value or a binding, or clears it with `null`. */
export function writeAppSecret(appId: string, name: string, binding: AppSecretBinding | null): void {
  if (source) throw new Error('A deployment gets its secrets from its env vars. Set the secret in Solus.')
  const secrets = readAppSecretBindings(appId)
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
