import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { profileDirectory, VaultManager } from '../../vendor/agentic-vault/index'
import type { PlatformSafeStorage } from '../platform/services'

const hexKey = z.string().regex(/^[a-f0-9]{64}$/)
export const personalProfileSchema = z.object({
  version: z.literal(1),
  code: z.string().regex(/^[a-zA-Z0-9_-]{43}\.[a-zA-Z0-9_-]{43}\.[A-Z2-7]{26,52}$/),
  unlock: hexKey,
  owner: hexKey,
  cliDigest: hexKey,
  transportDigest: hexKey,
}).strict()

export function profileFile(data: string) {
  return join(data, 'agentic-vault.bin')
}

export function binaryDigest(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export function personalProfile(data: string, storage: PlatformSafeStorage, file = profileFile(data)) {
  if (!storage.isEncryptionAvailable()) throw new Error('Unlock the system key store.')
  const read = () => personalProfileSchema.parse(JSON.parse(storage.decryptString(readFileSync(file))))
  const { code, cliDigest, transportDigest } = read()
  const directory = profileDirectory()
  const binary = join(data, 'agentic-vault-bin', 'av')
  const helper = join(data, 'agentic-vault-bin', 'av-iroh')
  if (!existsSync(binary) || binaryDigest(binary) !== cliDigest || binaryDigest(helper) !== transportDigest) {
    throw new Error('The installed vault executables changed.')
  }
  const manager = new VaultManager({ directory, binary, passphrase: async () => Buffer.from(read().unlock, 'utf8') })
  return { manager, directory, binary, code, credential: () => Buffer.from(read().owner, 'hex') }
}
