import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { SessionRepositoryReceiveResult } from '@solus/contracts/session-continuation'

export const RECEIVED_BUNDLE_MAX_BYTES = 1024 * 1024 * 1024
const RECEIPT_TTL_MS = 30 * 60_000

interface Receipt {
  sessionId: string
  size: number
  path: string
  secretHash: Buffer
  state: 'open' | 'uploading' | 'received'
  timer: ReturnType<typeof setTimeout>
}

export type SessionBundleUpload =
  | { kind: 'received' }
  | { kind: 'refused' }
  | { kind: 'bad-size' }

function hashSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

export class SessionBundleReceipts {
  private readonly receipts = new Map<string, Receipt>()

  constructor(private readonly folder: string) {}

  async open(sessionId: string, size: number, head: string): Promise<SessionRepositoryReceiveResult> {
    if (!Number.isSafeInteger(size) || size <= 0 || size > RECEIVED_BUNDLE_MAX_BYTES) throw new Error('The session bundle size is not valid.')
    if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('The session bundle head is not valid.')
    await mkdir(this.folder, { recursive: true, mode: 0o700 })
    const transferId = randomUUID()
    const uploadSecret = randomBytes(32).toString('base64url')
    const timer = setTimeout(() => { void this.remove(transferId) }, RECEIPT_TTL_MS)
    timer.unref()
    this.receipts.set(transferId, {
      sessionId, size, path: join(this.folder, `${transferId}.bundle`),
      secretHash: hashSecret(uploadSecret), state: 'open', timer,
    })
    return { transferId, uploadSecret }
  }

  async upload(transferId: string, secret: string, body: ReadableStream<Uint8Array> | null): Promise<SessionBundleUpload> {
    const receipt = this.receipts.get(transferId)
    if (!receipt || !timingSafeEqual(hashSecret(secret), receipt.secretHash) || receipt.state !== 'open' || !body) return { kind: 'refused' }
    receipt.state = 'uploading'
    let written = 0
    const source = Readable.fromWeb(body as import('node:stream/web').ReadableStream<Uint8Array>)
    source.on('data', (chunk: Buffer) => {
      written += chunk.byteLength
      if (written > receipt.size) source.destroy(new Error('The session bundle is larger than its declared size.'))
    })
    try {
      await pipeline(source, createWriteStream(receipt.path, { flags: 'wx', mode: 0o600 }))
    } catch {
      await this.remove(transferId)
      return { kind: 'bad-size' }
    }
    if (written !== receipt.size) {
      await this.remove(transferId)
      return { kind: 'bad-size' }
    }
    receipt.state = 'received'
    return { kind: 'received' }
  }

  receivedBundlePath(transferId: string, sessionId: string): string | null {
    const receipt = this.receipts.get(transferId)
    return receipt?.state === 'received' && receipt.sessionId === sessionId ? receipt.path : null
  }

  private async remove(transferId: string): Promise<void> {
    const receipt = this.receipts.get(transferId)
    if (!receipt) return
    this.receipts.delete(transferId)
    clearTimeout(receipt.timer)
    await rm(receipt.path, { force: true })
  }

  async stop(): Promise<void> {
    await Promise.all([...this.receipts.keys()].map((id) => this.remove(id)))
  }
}
