export interface MemoryByteLruLimits {
  maxEntries: number
  maxBytes: number
  maxEntryBytes: number
}

interface LruEntry<T> {
  value: T
  bytes: number
}

export class MemoryByteLru<T> {
  private readonly entries = new Map<string, LruEntry<T>>()
  private totalBytes = 0
  private scope: string | null = null

  constructor(private readonly limits: MemoryByteLruLimits) {}

  ensureScope(scope: string): void {
    if (this.scope === scope) return
    this.scope = scope
    this.clear()
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  peek(key: string): T | undefined {
    return this.entries.get(key)?.value
  }

  has(key: string): boolean {
    return this.entries.has(key)
  }

  set(key: string, value: T, bytes: number): boolean {
    if (bytes > this.limits.maxEntryBytes) return false
    const previous = this.entries.get(key)
    if (previous) {
      this.totalBytes -= previous.bytes
      this.entries.delete(key)
    }
    this.entries.set(key, { value, bytes })
    this.totalBytes += bytes
    while (this.entries.size > this.limits.maxEntries || this.totalBytes > this.limits.maxBytes) {
      const oldest = this.entries.entries().next().value
      if (!oldest) break
      this.totalBytes -= oldest[1].bytes
      this.entries.delete(oldest[0])
    }
    return true
  }

  delete(key: string): void {
    const existing = this.entries.get(key)
    if (!existing) return
    this.totalBytes -= existing.bytes
    this.entries.delete(key)
  }

  deleteMatching(predicate: (value: T, key: string) => boolean): void {
    for (const [key, entry] of this.entries) {
      if (!predicate(entry.value, key)) continue
      this.totalBytes -= entry.bytes
      this.entries.delete(key)
    }
  }

  clear(): void {
    this.entries.clear()
    this.totalBytes = 0
  }
}
