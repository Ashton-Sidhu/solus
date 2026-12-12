import { stat } from 'node:fs/promises'
import type { ProviderHistoryPage } from '@solus/contracts/session-history'
import { computeRowsDigest, copyCachedRowsDigest, noteCachedRowsDigest } from '../../data/sessions/history-blocks'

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
}

interface LoadedPage {
  page: ProviderHistoryPage
  snapshot: ProviderHistoryPage | null
}

function clonePage(page: ProviderHistoryPage): ProviderHistoryPage {
  const messages = page.messages.map((row) => ({ ...row }))
  copyCachedRowsDigest(page.messages, messages)
  return { ...page, messages }
}

export class ProviderHistoryPages {
  private readonly pages = new Map<string, CachedProviderPage>()
  private readonly loading = new Map<string, { revision: string; done: Promise<LoadedPage> }>()
  private bytes = 0

  readShared(key: string, revision: string | null): Promise<ProviderHistoryPage | null> | null {
    if (revision === null) return null
    const cached = this.read(key, revision)
    if (cached) return Promise.resolve(cached)
    const loading = this.loading.get(key)
    if (loading?.revision !== revision) return null
    return loading.done.then(({ snapshot }) => snapshot && clonePage(snapshot), () => null)
  }

  async readOrLoad(
    key: string,
    revision: string | null,
    readRevision: () => Promise<string | null>,
    load: () => Promise<ProviderHistoryPage>,
    canSave?: () => boolean,
  ): Promise<CachedPageResult> {
    if (revision === null) return { page: await load(), hit: false }
    const shared = this.readShared(key, revision)
    if (shared) {
      const page = await shared
      if (page) return { page, hit: true }
    }
    const done: Promise<LoadedPage> = load().then(async (page) => {
      const valid = revision === await readRevision() && this.loading.get(key)?.done === done && (!canSave || canSave())
      return { page, snapshot: valid ? this.save(key, revision, page) : null }
    })
    const entry = { revision, done }
    this.loading.set(key, entry)
    try {
      const { page } = await done
      return { page, hit: false }
    } finally {
      if (this.loading.get(key) === entry) this.loading.delete(key)
    }
  }

  read(key: string, revision: string | null): ProviderHistoryPage | null {
    const entry = this.pages.get(key)
    if (!entry || revision === null || entry.revision !== revision) return null
    this.pages.delete(key)
    this.pages.set(key, entry)
    return clonePage(entry.page)
  }

  save(key: string, revision: string, page: ProviderHistoryPage): ProviderHistoryPage {
    const { rowsHash, bytes, hasInlineImages } = computeRowsDigest(page.messages)
    noteCachedRowsDigest(page.messages, rowsHash, hasInlineImages)
    const stored = clonePage(page)
    if (bytes > 4 * 1024 * 1024) return stored
    this.bytes -= this.pages.get(key)?.bytes ?? 0
    this.pages.delete(key)
    this.pages.set(key, { revision, page: stored, bytes })
    this.bytes += bytes
    while (this.bytes > MAX_CACHED_BYTES || this.pages.size > 128) {
      const oldest = this.pages.entries().next().value!
      this.bytes -= oldest[1].bytes
      this.pages.delete(oldest[0])
    }
    return stored
  }
}
