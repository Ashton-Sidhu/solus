import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { dataDir } from '../platform/paths'
import { secretStore } from '../platform/secrets'


const storedSecretsSchema = z.record(z.string(), z.string())
export interface AppSecretValues { [name: string]: string }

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

export function readAppSecrets(appId: string): AppSecretValues {
  if (source) return source(appId)
  return secretStore().loadJson(keyOf(appId), electronPath(appId), storedSecretsSchema) ?? {}
}

export function writeAppSecret(appId: string, name: string, value: string | null): void {
  if (source) throw new Error('A deployment gets its secrets from its env vars. Set the secret in Solus.')
  const secrets = readAppSecrets(appId)
  if (value === null) delete secrets[name]
  else secrets[name] = value
  if (Object.keys(secrets).length === 0) secretStore().remove(keyOf(appId), electronPath(appId))
  else secretStore().saveJson(keyOf(appId), electronPath(appId), secrets)
}

export function removeAppSecrets(appId: string): void {
  if (source) return
  secretStore().remove(keyOf(appId), electronPath(appId))
}
