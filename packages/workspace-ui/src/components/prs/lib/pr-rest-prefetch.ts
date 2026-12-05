export const REST_PREFETCH_MS = 150

export class RestPrefetch<Key> {
  private waiting: { key: Key; timer: ReturnType<typeof setTimeout> } | null = null

  constructor(
    private readonly read: (key: Key) => void,
    private readonly delayMs = REST_PREFETCH_MS,
  ) {}

  rest(key: Key): void {
    if (this.waiting?.key === key) return
    this.cancel()
    const timer = setTimeout(() => {
      this.waiting = null
      this.read(key)
    }, this.delayMs)
    this.waiting = { key, timer }
  }

  leave(key: Key): void {
    if (this.waiting?.key === key) this.cancel()
  }

  cancel(): void {
    if (this.waiting) clearTimeout(this.waiting.timer)
    this.waiting = null
  }
}
