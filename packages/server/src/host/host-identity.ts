import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { z } from 'zod'
import { hostProofMessage, toBase64Url, type HealthProof } from '@solus/contracts/host-identity'
import { createLogger } from '../logger'
import { solusDir } from '../platform/paths'

const log = createLogger('main', 'host-identity')

export interface HostIdentity {
  publicKey(): string
  proveTo(nonce: string, hostId: string): HealthProof
}

const IDENTITY_FILE = 'host-identity.json'
const storedIdentitySchema = z.object({ privateKeyPem: z.string().min(1) })

function readPrivateKey(file: string): KeyObject {
  const stored = storedIdentitySchema.parse(JSON.parse(readFileSync(file, 'utf-8')))
  return createPrivateKey(stored.privateKeyPem)
}

export function readHostPublicKey(dir: string): string | null {
  try {
    return createPublicKey(readPrivateKey(join(dir, IDENTITY_FILE))).export({ format: 'jwk' }).x ?? null
  } catch {
    return null
  }
}

export function loadHostIdentity(dir: string = solusDir()): HostIdentity {
  const privateKey = loadOrCreatePrivateKey(dir)
  const publicJwk = createPublicKey(privateKey).export({ format: 'jwk' })
  if (!publicJwk.x) throw new Error('The host identity key has no public part.')
  const publicKey = publicJwk.x
  return {
    publicKey: () => publicKey,
    proveTo: (nonce, hostId) => ({ signature: toBase64Url(sign(null, hostProofMessage(nonce, hostId), privateKey)) }),
  }
}

function loadOrCreatePrivateKey(dir: string): KeyObject {
  const file = join(dir, IDENTITY_FILE)
  if (existsSync(file)) {
    try {
      return readPrivateKey(file)
    } catch (error) {
      log.warn('host_identity_unreadable', { file, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const { privateKey } = generateKeyPairSync('ed25519')
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify({ privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }) }, null, 2), { mode: 0o600 })
  log.info('host_identity_created', {})
  return privateKey
}

let current: HostIdentity | null = null

export function hostIdentity(): HostIdentity {
  current ??= loadHostIdentity()
  return current
}
