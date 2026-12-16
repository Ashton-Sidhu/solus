import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { vaultItemSourceSchema, type VaultItemSource } from '@solus/contracts/vault-items'
import { SecretStore } from '../../vendor/agentic-vault/index'
import { dataDir } from '../platform/paths'
import { secretProtection, secretStore } from '../platform/secrets'

function hostToken(code: string): Buffer {
  if (secretProtection() === 'file' || !secretStore().canSave()) throw new Error('Agentic Vault requires the OS key store on this host.')
  const id = 'av-owner-' + createHash('sha256').update(code).digest('hex').slice(0, 24)
  const file = join(dataDir(), id + '.bin')
  const schema = z.string().regex(/^[a-f0-9]{64}$/)
  const stored = secretStore().loadJson(id, file, schema)
  if (stored) return Buffer.from(stored, 'hex')
  const token = randomBytes(32)
  secretStore().saveJson(id, file, token.toString('hex'))
  return token
}

export class AgenticItems extends SecretStore<VaultItemSource> {
  constructor(directory: string, code: string, credential = hostToken) {
    super(directory, code, credential, vaultItemSourceSchema.options)
  }
}
