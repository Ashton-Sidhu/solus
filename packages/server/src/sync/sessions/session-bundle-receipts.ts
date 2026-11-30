import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { SessionRepositoryReceiveResult } from '@solus/contracts/session-continuation'

/** The largest push this host takes. A session repository is below the cloud push limit (900 MiB). */
export const RECEIVED_BUNDLE_MAX_BYTES = 1024 * 1024 * 1024
/** A push must arrive, and the sync must read it, in this time after it opens. */
const RECEIPT_TTL_MS = 30 * 60_000

interface Receipt {
  sessionId: string
  size: number
  path: string
  /** SHA-256 of the upload secret. The secret itself is not kept. */
  secretHash: Buffer
  /** `open` takes one upload; `uploading` and `received` take no other. */
  state: 'open' | 'uploading' | 'received'
  timer: ReturnType<typeof setTimeout>
}

export type SessionBundleUpload =
  | { kind: 'received' }
  /** An unknown transfer, a wrong secret, or a transfer that took its upload. */
  | { kind: 'refused' }
  /** The bytes were not the size that the push declared. */
  | { kind: 'bad-size' }

function hashSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

/**
 * The session repository pushes that this host takes (docs/plans/continue-on-another-host.md
 * decision 5): the source host opens one with `sessionRepositoryReceive`, then sends
 * the file to `PUT /session-bundles/<transferId>` with the upload secret. Each push
 * takes one upload of its declared size, and ends after `RECEIPT_TTL_MS`.
 */
export class SessionBundleReceipts {
  private readonly receipts = new Map<string, Receipt>()

  /** `folder` is owned by this host; each received file is in it until its push ends. */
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

  /** Writes the body of one upload. A wrong size removes the push: the source opens another. */
  async upload(transferId: string, secret: string, body: ReadableStream<Uint8Array> | null): Promise<SessionBundleUpload> {
    const receipt = this.receipts.get(transferId)
    if (!receipt || !timingSafeEqual(hashSecret(secret), receipt.secretHash) || receipt.state !== 'open' || !body) return { kind: 'refused' }
    receipt.state = 'uploading'
    let written = 0
    // SAFETY: a web stream of bytes reads as a Node stream of Buffers.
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

  /** The file of a push that arrived, for the sync of `sessionId`; null for any other. */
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
