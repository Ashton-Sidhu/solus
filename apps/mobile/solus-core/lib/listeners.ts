export class Listeners {
  private readonly listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  notify(): void {
    for (const listener of Array.from(this.listeners)) listener()
  }
}

export class KeyedListeners {
  private readonly listeners = new Map<string, Set<() => void>>()

  subscribe(key: string, listener: () => void): () => void {
    const held = this.listeners.get(key)
    if (held) held.add(listener)
    else this.listeners.set(key, new Set([listener]))
    return () => {
      const current = this.listeners.get(key)
      if (!current?.delete(listener) || current.size > 0) return
      this.listeners.delete(key)
    }
  }

  notify(key: string): void {
    const held = this.listeners.get(key)
    if (held) for (const listener of Array.from(held)) listener()
  }
}
