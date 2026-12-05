import type { z } from 'zod'
import type { DocumentChange, DocumentKey, DocumentSyncStorage } from './document-sync'


export interface HomeHostDocumentCalls<D, K extends string> {
  get(): Promise<D>
  patch(change: DocumentChange<D, K>): Promise<D>
}

export interface HomeHostDocumentPorts<D, K extends string> {
  homeHostId(): string | null
  callsFor(hostId: string): HomeHostDocumentCalls<D, K> | null
  document(): D
  adopt(document: D): void
  storage: DocumentSyncStorage
  storageKey(hostId: string): string
  pendingSchema: z.ZodType<DocumentChange<D, K>>
}

function same<V>(left: V, right: V): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function sorted<D extends object>(document: D): D {
  return Object.fromEntries(Object.entries(document).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))) as D
}

export class HomeHostDocument<D extends object, K extends DocumentKey<D>> {
  private readHostId: string | null = null
  private isSending = false
  private sendAgain = false

  constructor(private readonly ports: HomeHostDocumentPorts<D, K>, private readonly empty: () => D) {}

  refresh(): void {
    const homeId = this.ports.homeHostId()
    if (!homeId || !this.ports.callsFor(homeId)) {
      this.readHostId = null
      return
    }
    if (this.readHostId === homeId) return
    this.readHostId = homeId
    void this.sync()
  }

  forget(): void {
    this.readHostId = null
  }

  recordLocalChange(change: DocumentChange<D, K>): void {
    const homeId = this.ports.homeHostId()
    if (!homeId) return
    const pending = this.pending(homeId)
    const setKeys = Object.keys(change.set)
    pending.reset = pending.reset.filter((key) => !setKeys.includes(key))
    Object.assign(pending.set, structuredClone(change.set))
    for (const key of change.reset) {
      delete pending.set[key]
      if (!pending.reset.includes(key)) pending.reset.push(key)
    }
    this.storePending(homeId, pending)
    void this.sync()
  }

  hostChanged(hostId: string): void {
    if (hostId === this.ports.homeHostId()) void this.sync()
  }

  private async sync(): Promise<void> {
    if (this.isSending) {
      this.sendAgain = true
      return
    }
    const homeId = this.ports.homeHostId()
    const calls = homeId ? this.ports.callsFor(homeId) : null
    if (!homeId || !calls) return
    this.isSending = true
    try {
      const pending = this.pending(homeId)
      const hasPending = Object.keys(pending.set).length > 0 || pending.reset.length > 0
      const copy = hasPending ? await calls.patch(pending) : await calls.get()
      if (hasPending) this.dropSent(homeId, pending)
      if (this.ports.homeHostId() !== homeId) return
      const next = this.withPending(copy, this.pending(homeId))
      if (!same(sorted(next), sorted(this.ports.document()))) this.ports.adopt(next)
    } catch {
      this.readHostId = null
    } finally {
      this.isSending = false
      if (this.sendAgain) {
        this.sendAgain = false
        void this.sync()
      }
    }
  }

  private withPending(copy: D, pending: DocumentChange<D, K>): D {
    const result = structuredClone(copy)
    for (const key of pending.reset) delete result[key]
    return Object.assign(result, structuredClone(pending.set))
  }

  private dropSent(hostId: string, sent: DocumentChange<D, K>): void {
    const now = this.pending(hostId)
    for (const [key, value] of Object.entries(sent.set)) {
      if (Object.hasOwn(now.set, key) && same(Object.getOwnPropertyDescriptor(now.set, key)?.value, value)) Reflect.deleteProperty(now.set, key)
    }
    now.reset = now.reset.filter((key) => !sent.reset.includes(key))
    this.storePending(hostId, now)
  }

  private pending(hostId: string): DocumentChange<D, K> {
    const raw = this.ports.storage.getItem(this.ports.storageKey(hostId))
    const none = { set: this.empty(), reset: [] }
    if (!raw) return none
    try {
      const parsed = this.ports.pendingSchema.safeParse(JSON.parse(raw))
      return parsed.success ? parsed.data : none
    } catch {
      return none
    }
  }

  private storePending(hostId: string, pending: DocumentChange<D, K>): void {
    if (Object.keys(pending.set).length === 0 && pending.reset.length === 0) this.ports.storage.removeItem(this.ports.storageKey(hostId))
    else this.ports.storage.setItem(this.ports.storageKey(hostId), JSON.stringify(pending))
  }
}
