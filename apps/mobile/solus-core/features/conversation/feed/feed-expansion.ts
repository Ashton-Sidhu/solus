export class FeedExpansion {
  private readonly open = new Set<string>()
  private readonly keyListeners = new Map<string, Set<() => void>>()
  private readonly listeners = new Set<(key: string) => void>()

  isOpen = (key: string): boolean => this.open.has(key)

  setOpen(key: string, open: boolean): void {
    if (this.open.has(key) === open) return
    if (open) this.open.add(key)
    else this.open.delete(key)
    for (const listener of Array.from(this.listeners)) listener(key)
    for (const listener of Array.from(this.keyListeners.get(key) ?? [])) listener()
  }

  toggle(key: string): void {
    this.setOpen(key, !this.open.has(key))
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
