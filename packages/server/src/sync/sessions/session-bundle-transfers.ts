import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream, type ReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionRepositoryBundleResult } from '@solus/contracts/rpc'
import type { SessionRepositories } from './session-repository'

const IDLE_MS = 10 * 60_000

/** The host route that streams the file of one transfer: `<prefix><transferId>`. */
export const SESSION_BUNDLE_ROUTE_PREFIX = '/session-bundles/'
/** Only this route sends this type. A host that answers with a different type does not have the route. */
export const SESSION_BUNDLE_CONTENT_TYPE = 'application/x-git-bundle'

interface Transfer {
  sessionId: string
  path: string
  folder: string
  size: number
  /** SHA-256 of the download secret. The secret itself is not kept. */
  secretHash: Buffer
  timer: ReturnType<typeof setTimeout>
}

export type SessionBundleDownload =
  | { kind: 'stream'; size: number; start: number; stream: ReadStream }
  | { kind: 'refused' }
  | { kind: 'bad-range'; size: number }

function hashSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

/** Short-lived files for a binary repository transfer: each is read as one HTTP stream. */
export class SessionBundleTransfers {
  private readonly transfers = new Map<string, Transfer>()

  constructor(private readonly repositories: SessionRepositories) {}

  async start(sessionId: string, repository: string, have: string | null): Promise<SessionRepositoryBundleResult> {
    const folder = await mkdtemp(join(tmpdir(), 'solus-session-bundle-'))
    const path = join(folder, 'repository.bundle')
    try {
      const result = await this.repositories.named(repository).bundleSince(have, path)
      if (result.kind !== 'written') {
        await rm(folder, { recursive: true, force: true })
        if (result.kind === 'current' && !result.head) return { state: 'no-repository' }
        return { state: result.kind, head: result.head }
      }
      const transferId = randomUUID()
      const size = (await stat(path)).size
      const downloadSecret = randomBytes(32).toString('base64url')
      const timer = setTimeout(() => { void this.remove(transferId) }, IDLE_MS)
      timer.unref()
      this.transfers.set(transferId, { sessionId, path, folder, size, secretHash: hashSecret(downloadSecret), timer })
      return { state: 'ready', transferId, size, head: result.head, downloadSecret }
    } catch (error) {
      await rm(folder, { recursive: true, force: true })
      throw error
    }
  }

  /**
   * A stream of the file from byte `start`, when `secret` is the download secret of the
   * transfer. An unknown transfer and a wrong secret get the same answer. The transfer
   * ends when a stream reads the last byte of the file.
   */
  download(transferId: string, secret: string, start: number): SessionBundleDownload {
    const transfer = this.transfers.get(transferId)
    if (!transfer || !timingSafeEqual(hashSecret(secret), transfer.secretHash)) return { kind: 'refused' }
    if (!Number.isSafeInteger(start) || start < 0 || start >= transfer.size) return { kind: 'bad-range', size: transfer.size }
    this.touch(transferId, transfer)
    const stream = createReadStream(transfer.path, { start })
    let readToEnd = false
    stream.on('data', () => this.touch(transferId, transfer))
    stream.on('end', () => { readToEnd = true })
    // After 'close' the file is not open, so the folder can go on every platform.
    stream.on('close', () => { if (readToEnd) void this.remove(transferId) })
    return { kind: 'stream', size: transfer.size, start, stream }
  }

  /** Each read starts the idle time again. */
  private touch(transferId: string, transfer: Transfer): void {
    if (this.transfers.get(transferId) !== transfer) return
    clearTimeout(transfer.timer)
    transfer.timer = setTimeout(() => { void this.remove(transferId) }, IDLE_MS)
    transfer.timer.unref()
  }

  private async remove(transferId: string): Promise<void> {
    const transfer = this.transfers.get(transferId)
    if (!transfer) return
    this.transfers.delete(transferId)
    clearTimeout(transfer.timer)
    await rm(transfer.folder, { recursive: true, force: true })
  }

  async stop(): Promise<void> {
    await Promise.all([...this.transfers.keys()].map((id) => this.remove(id)))
  }
}
