import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto'
import { watch } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { request } from 'node:https'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import {
  sameVaultItemName, vaultFieldNameSchema, vaultImportItemSchema, vaultItemNameSchema, vaultItemSourceSchema,
  type VaultImportItem, type VaultItem, type VaultItemSaveRequest, type VaultItemSource,
} from '@solus/contracts/vault-items'
import { dataDir } from '../platform/paths'
import { secretProtection, secretStore } from '../platform/secrets'

const header = z.object({
  id: z.string().uuid(),
  name: vaultItemNameSchema,
  source: vaultItemSourceSchema,
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  revision: z.string().regex(/^[A-Z2-7]{26,64}$/),
})
const summary = header.extend({ fieldNames: z.array(vaultFieldNameSchema).min(1).max(32) }).strict()
const saved = header.and(vaultImportItemSchema.strip())
type Summary = z.infer<typeof summary>
type Saved = z.infer<typeof saved>
type Operation =
  | { action: 'list' }
  | { action: 'read' | 'delete'; id: string; revision: string }
  | { action: 'save'; items: Saved[] }

function hostToken(code: string): Buffer {
  if (secretProtection() === 'file' || !secretStore().canSave()) throw new Error('Agentic Vault requires the OS key store on this host.')
  const id = 'av-owner-' + createHash('sha256').update(code).digest('hex').slice(0, 24)
  const file = join(dataDir(), id + '.bin')
  const schema = z.string().regex(/^[a-f0-9]{64}$/)
  const stored = secretStore().loadJsonToChange(id, file, schema)
  if (stored) return Buffer.from(stored, 'hex')
  const token = randomBytes(32)
  secretStore().saveJson(id, file, token.toString('hex'))
  return token
}

export class AgenticItems {
  constructor(
    private readonly directory: string,
    private readonly code: string,
    private readonly credential = hostToken,
  ) {}

  watch(changed: () => void): () => void {
    let timer: NodeJS.Timeout | undefined
    if (!isAbsolute(this.directory)) return () => {}
    try {
      const watcher = watch(this.directory, { persistent: false }, (_event, name) => {
        if (name && !['profile.db', 'owner.sock', 'owner.crt'].includes(name)) return
        if (timer) return
        timer = setTimeout(() => {
          timer = undefined
          changed()
        }, 250)
        timer.unref()
      })
      watcher.on('error', () => watcher.close())
      return () => {
        clearTimeout(timer)
        watcher.close()
      }
    } catch {
      return () => {}
    }
  }

  private async send(operation: Operation): Promise<string> {
    if (!isAbsolute(this.directory) || !/^[a-zA-Z0-9_-]{43}\.[a-zA-Z0-9_-]{43}\.[A-Z2-7]{26,52}$/.test(this.code)) {
      throw new Error('Check the Agentic Vault profile and vault code.')
    }
    const ca = await readFile(join(this.directory, 'owner.crt'))
    const certificate = new X509Certificate(ca)
    const publicKey = certificate.publicKey.export({ format: 'jwk' })
    if (publicKey.crv !== 'Ed25519' || publicKey.x !== this.code.split('.')[0]) throw new Error('Agentic Vault identity mismatch.')
    const key = this.credential(this.code)
    try {
      return await new Promise<string>((resolve, reject) => {
        const req = request({
          socketPath: join(this.directory, 'owner.sock'),
          servername: 'vault.local', ca: certificate.toString(), minVersion: 'TLSv1.3',
          method: 'POST', path: '/v1/items', agent: false, signal: AbortSignal.timeout(25_000),
          headers: { Host: 'vault.local', Authorization: 'Bearer ' + key.toString('base64url'), 'Vault-Code': this.code, 'Content-Type': 'application/json' },
        }, (res) => {
          if (res.statusCode !== 200) {
            res.destroy()
            const fingerprint = createHash('sha256').update(key).digest('hex')
            reject(new Error(`Agentic Vault refused the request. Check the revision, conflicts and host approval. Host fingerprint ${fingerprint}.`))
            return
          }
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (chunk: string) => {
            text += chunk
            if (text.length > 16 * 1024 * 1024) res.destroy(new Error('Vault response too large.'))
          })
          res.on('error', () => reject(new Error('Agentic Vault response interrupted.')))
          res.on('end', () => resolve(text))
        })
        req.on('error', () => reject(new Error('Unlock Agentic Vault on the host.')))
        req.end(JSON.stringify(operation))
      })
    } finally {
      key.fill(0)
    }
  }

  async list(): Promise<Summary[]> {
    const result = summary.array().safeParse(JSON.parse(await this.send({ action: 'list' })))
    if (!result.success) throw new Error('Invalid vault item list.')
    return result.data
  }

  async fields(item: Summary) {
    const response = await this.send({ action: 'read', id: item.id, revision: item.revision })
    const result = saved.array().length(1).safeParse(JSON.parse(response))
    const found = result.data?.[0]
    if (!found || found.id !== item.id || found.revision !== item.revision) throw new Error('Vault item changed. Refresh and try again.')
    return found.fields
  }

  async save(input: VaultItemSaveRequest, source: VaultItemSource, existing: Summary | undefined, now: number) {
    if (input.id && !existing) throw new Error('This item is not in the vault.')
    const fields = input.fields ?? (existing && await this.fields(existing))
    if (!fields || input.link) throw new Error('Give the item at least one value.')
    const id = existing?.id ?? randomUUID()
    await this.send({ action: 'save', items: [{
      id, name: input.name, fields, source: existing?.source ?? source, revision: existing?.revision ?? '',
      createdAt: existing?.createdAt ?? now, updatedAt: now,
    }] })
    return id
  }

  async remove(item: Summary) {
    await this.send({ action: 'delete', id: item.id, revision: item.revision })
  }

  async import(items: VaultImportItem[], source: VaultItemSource, existing: VaultItem[], now: number) {
    const names = existing.map(item => item.name)
    let renamed = 0
    const records = items.map(item => {
      let name = item.name
      for (let suffix = 2; names.some(other => sameVaultItemName(other, name)); suffix++) name = `${item.name.slice(0, 90)} (${suffix})`
      if (item.name !== name) renamed++
      names.push(name)
      return { id: randomUUID(), name, fields: item.fields, source, revision: '', createdAt: now, updatedAt: now }
    })
    if (records.length) await this.send({ action: 'save', items: records })
    return { ids: records.map(record => record.id), renamed }
  }
}
