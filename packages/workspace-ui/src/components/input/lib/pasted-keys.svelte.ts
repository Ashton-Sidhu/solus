import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { duplicatePastedSecretNames, type PastedSecretLine } from '@solus/contracts/pasted-secrets'

export interface PastedKey {
  id: number
  name: string
  value: string
  text: string
}

const NO_KEYS: readonly PastedKey[] = []

class PastedKeys {
  private readonly owners = new SvelteMap<string, PastedKey[]>()
  private readonly securing = new SvelteSet<string>()
  private nextId = 1

  keysFor(ownerId: string): readonly PastedKey[] {
    return this.owners.get(ownerId) ?? NO_KEYS
  }

  has(ownerId: string): boolean {
    return this.owners.has(ownerId)
  }

  isSecuring(ownerId: string): boolean {
    return this.securing.has(ownerId)
  }

  duplicateNames(ownerId: string): Set<string> {
    return duplicatePastedSecretNames(this.keysFor(ownerId).map((key) => key.name))
  }

  add(ownerId: string, secrets: readonly PastedSecretLine[]): void {
    const added = secrets.map((secret) => ({ id: this.nextId++, name: secret.name, value: secret.value, text: secret.text }))
    const keys = this.owners.get(ownerId)
    if (keys) keys.push(...added)
    else {
      const created = $state(added)
      this.owners.set(ownerId, created)
    }
  }

  rename(ownerId: string, keyId: number, name: string): void {
    const key = this.owners.get(ownerId)?.find((candidate) => candidate.id === keyId)
    if (key) key.name = name
  }

  remove(ownerId: string, keyId: number): PastedKey | null {
    const keys = this.owners.get(ownerId)
    const index = keys?.findIndex((key) => key.id === keyId) ?? -1
    if (!keys || index === -1) return null
    const [removed] = keys.splice(index, 1)
    if (keys.length === 0) this.owners.delete(ownerId)
    return removed
  }

  async secure(ownerId: string, save: (value: string) => Promise<string>): Promise<{ name: string; file: string }[]> {
    if (this.securing.has(ownerId)) return []
    this.securing.add(ownerId)
    const saved: { name: string; file: string }[] = []
    try {
      for (const key of this.keysFor(ownerId).slice()) {
        const file = await save(key.value)
        if (this.remove(ownerId, key.id)) saved.push({ name: key.name, file })
      }
    } finally {
      this.securing.delete(ownerId)
    }
    return saved
  }
}

export const pastedKeys = new PastedKeys()

export function maskedPastedKey(value: string): string {
  return `${value.slice(0, Math.min(8, Math.floor(value.length / 4)))}${'•'.repeat(8)}${value.slice(-4)}`
}
