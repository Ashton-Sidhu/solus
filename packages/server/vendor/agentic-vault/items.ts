import { createHash, randomUUID, X509Certificate } from 'node:crypto'
import { watch } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { request } from 'node:https'
import { isAbsolute, join } from 'node:path'

export interface SecretField {
  name: string
  value: string
}

export interface ItemSummary<S extends string> {
  id: string
  name: string
  source: S
  createdAt: number
  updatedAt: number
  revision: string
  fieldNames: string[]
}

type Input = { name: string; fields: SecretField[] }
type Saved<S extends string> = Omit<ItemSummary<S>, 'fieldNames'> & Input
type Operation<S extends string> =
  | { action: 'list' }
  | { action: 'read' | 'delete'; id: string; revision: string }
  | { action: 'save'; items: Saved<S>[] }

function validName(name: string, limit: number): boolean {
  return typeof name === 'string' && !!name.trim() && name.length <= limit
}

function validFields(fields: SecretField[]): boolean {
  return Array.isArray(fields) && fields.length > 0 && fields.length <= 32 &&
    fields.every(field => field && validName(field.name, 64) && typeof field.value === 'string' && field.value.length > 0 && field.value.length <= 8192) &&
    new Set(fields.map(field => field.name.trim().toLowerCase())).size === fields.length
}

export class SecretStore<S extends string = string> {
  private readonly code: string

  constructor(
    private readonly directory: string,
    code: string,
    private readonly credential: (code: string) => Buffer,
    private readonly sources?: readonly S[],
  ) {
    this.code = code.replace(/:[a-f0-9]{64}$/, '')
  }

  private validHeader(item: ItemSummary<S> | Saved<S>, creating = false): boolean {
    return !!item && typeof item.id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(item.id) &&
      validName(item.name, 100) && validName(item.source, 64) && (!this.sources || this.sources.includes(item.source)) &&
      Number.isSafeInteger(item.createdAt) && item.createdAt >= 0 && Number.isSafeInteger(item.updatedAt) && item.updatedAt >= 0 &&
      (creating ? item.revision === '' : typeof item.revision === 'string' && /^[A-Z2-7]{26,64}$/.test(item.revision))
  }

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

  private async send(operation: Operation<S>): Promise<string> {
    if (!isAbsolute(this.directory) || !/^[a-zA-Z0-9_-]{43}\.[a-zA-Z0-9_-]{43}\.[A-Z2-7]{26,52}$/.test(this.code)) {
      throw new Error('Check the Agentic Vault profile and vault code.')
    }
    if (operation.action === 'save' && (!operation.items.length || operation.items.length > 100 ||
        operation.items.some(item => !validFields(item.fields) || !validName(item.name, 100) || !validName(item.source, 64) ||
          this.sources && !this.sources.includes(item.source)))) throw new Error('Invalid vault items.')
    const ca = await readFile(join(this.directory, 'owner.crt'))
    const certificate = new X509Certificate(ca)
    const publicKey = certificate.publicKey.export({ format: 'jwk' })
    if (publicKey.crv !== 'Ed25519' || publicKey.x !== this.code.split('.')[0]) throw new Error('Agentic Vault identity mismatch.')
    const key = this.credential(this.code)
    try {
      if (key.length !== 32) throw new Error('Invalid vault owner credential.')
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

  async list(): Promise<ItemSummary<S>[]> {
    const result: ItemSummary<S>[] = JSON.parse(await this.send({ action: 'list' }))
    if (!Array.isArray(result) || result.some(item => !this.validHeader(item) || !Array.isArray(item.fieldNames) ||
        item.fieldNames.length < 1 || item.fieldNames.length > 32 || item.fieldNames.some(name => !validName(name, 64)) ||
        Object.keys(item).some(key => !['id', 'name', 'source', 'createdAt', 'updatedAt', 'revision', 'fieldNames'].includes(key)))) {
      throw new Error('Invalid vault item list.')
    }
    return result
  }

  async fields(item: ItemSummary<S>): Promise<SecretField[]> {
    const response = await this.send({ action: 'read', id: item.id, revision: item.revision })
    const records: Saved<S>[] = JSON.parse(response)
    const found = Array.isArray(records) && records.length === 1 ? records[0] : null
    if (!found || !this.validHeader(found) || found.id !== item.id || found.revision !== item.revision || !validFields(found.fields)) {
      throw new Error('Vault item changed. Refresh and try again.')
    }
    return found.fields.map(({ name, value }) => ({ name, value }))
  }

  async save(input: { id?: string; name: string; fields?: SecretField[]; link?: { vaultId: string; itemId: string } }, source: S, existing: ItemSummary<S> | undefined, now = Date.now()) {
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

  async restore(items: Omit<Saved<S>, 'revision'>[]) {
    const records = items.map(({ id, name, fields, source, createdAt, updatedAt }) =>
      ({ id, name, fields, source, createdAt, updatedAt, revision: '' }))
    if (records.some(item => !this.validHeader(item, true)) || new Set(records.map(item => item.id)).size !== records.length) {
      throw new Error('Invalid items for restore.')
    }
    if (records.length) await this.send({ action: 'save', items: records })
  }

  async remove(item: ItemSummary<S>) {
    await this.send({ action: 'delete', id: item.id, revision: item.revision })
  }

  async import(items: Input[], source: S, existing: { name: string }[], now = Date.now()) {
    const names = existing.map(item => item.name)
    let renamed = 0
    const records = items.map(item => {
      let name = item.name
      for (let suffix = 2; names.some(other => other.trim().toLowerCase() === name.trim().toLowerCase()); suffix++) name = `${item.name.slice(0, 90)} (${suffix})`
      if (item.name !== name) renamed++
      names.push(name)
      return { id: randomUUID(), name, fields: item.fields, source, revision: '', createdAt: now, updatedAt: now }
    })
    if (records.length) await this.send({ action: 'save', items: records })
    return { ids: records.map(record => record.id), renamed }
  }
}
