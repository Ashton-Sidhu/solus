export class FeedExpansion {
  private readonly open = new Map<string, boolean>()
  private readonly keyListeners = new Map<string, Set<() => void>>()
  private readonly listeners = new Set<(key: string) => void>()

  isOpen = (key: string, fallback = false): boolean => this.open.get(key) ?? fallback

  setOpen(key: string, open: boolean): void {
    if (this.open.get(key) === open) return
    this.open.set(key, open)
    for (const listener of Array.from(this.listeners)) listener(key)
    for (const listener of Array.from(this.keyListeners.get(key) ?? [])) listener()
  }

  toggle(key: string): void {
    this.setOpen(key, !this.isOpen(key))
  }

  subscribe(listener: (key: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  subscribeKey(key: string, listener: () => void): () => void {
    let listeners = this.keyListeners.get(key)
    if (!listeners) {
      listeners = new Set()
      this.keyListeners.set(key, listeners)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) this.keyListeners.delete(key)
    }
  }
}
