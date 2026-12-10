import { stat } from 'node:fs/promises'
import type { ProviderHistoryPage } from '@solus/contracts/session-history'
import { computeRowsDigest, noteCachedRowsDigest } from '../../data/sessions/history-blocks'

export async function historyFileRevision(path: string): Promise<string | null> {
  try {
    const file = await stat(path, { bigint: true })
    return JSON.stringify([path, ...[file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].map(String)])
  } catch {
    return null
  }
}

const MAX_CACHED_BYTES = 128 * 1024 * 1024

export interface CachedPageResult {
  page: ProviderHistoryPage
  hit: boolean
}

interface CachedProviderPage {
  revision: string
  page: ProviderHistoryPage
  bytes: number
  rowsHash: string
  hasInlineImages: boolean
}

function clonePage(page: ProviderHistoryPage): ProviderHistoryPage {
  return {
    ...page,
    messages: page.messages.map((row) => ({ ...row })),
  }
}

export class ProviderHistoryPages {
  private readonly pages = new Map<string, CachedProviderPage>()
  private readonly loading = new Map<string, { revision: string; done: Promise<unknown> }>()
  private bytes = 0

  async readShared(key: string, revision: string | null): Promise<ProviderHistoryPage | null> {
    const cached = this.read(key, revision)
    if (cached || revision === null) return cached
    const loading = this.loading.get(key)
    if (loading?.revision !== revision) return null
    await loading.done.catch(() => {})
    return this.read(key, revision)
  }

  reading<T>(key: string, revision: string | null, done: Promise<T>): Promise<T> {
    if (revision === null) return done
    const entry = { revision, done }
    this.loading.set(key, entry)
    const settled = () => { if (this.loading.get(key) === entry) this.loading.delete(key) }
    done.then(settled, settled)
    return done
  }

  async readOrLoad(
    key: string,
    revision: string | null,
    readRevision: () => Promise<string | null>,
    load: () => Promise<ProviderHistoryPage>,
    canSave?: () => boolean,
  ): Promise<CachedPageResult> {
    const cached = await this.readShared(key, revision)
    if (cached) return { page: cached, hit: true }
    const page = await this.reading(key, revision, (async () => {
      const loaded = await load()
      if (revision && (!canSave || canSave()) && revision === await readRevision()) {
        this.save(key, revision, loaded)
      }
      return loaded
    })())
    return { page, hit: false }
  }

  read(key: string, revision: string | null): ProviderHistoryPage | null {
    const entry = this.pages.get(key)
    if (!entry || revision === null || entry.revision !== revision) return null
    this.pages.delete(key)
    this.pages.set(key, entry)
    const cloned = clonePage(entry.page)
    noteCachedRowsDigest(cloned.messages, entry.rowsHash, entry.hasInlineImages)
    return cloned
  }

  save(key: string, revision: string, page: ProviderHistoryPage): void {
    const { rowsHash, bytes, hasInlineImages } = computeRowsDigest(page.messages)
    if (bytes > 4 * 1024 * 1024) return
    this.bytes -= this.pages.get(key)?.bytes ?? 0
    this.pages.delete(key)
    const stored = clonePage(page)
    this.pages.set(key, { revision, page: stored, bytes, rowsHash, hasInlineImages })
    noteCachedRowsDigest(page.messages, rowsHash, hasInlineImages)
    this.bytes += bytes
    while (this.bytes > MAX_CACHED_BYTES || this.pages.size > 128) {
      const oldest = this.pages.entries().next().value!
      this.bytes -= oldest[1].bytes
      this.pages.delete(oldest[0])
    }
  }
}
