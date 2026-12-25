import { detectPastedSecrets, duplicatePastedSecretNames, type PastedSecretLine } from '@solus/contracts/pasted-secrets'
import { Listeners } from '../../lib/listeners'
import { textEdit } from './composer-drafts'

export interface PastedKey {
  readonly id: number
  readonly name: string
  readonly value: string
  readonly text: string
}

const NO_KEYS: readonly PastedKey[] = []

export function takePastedKeys(previous: string, text: string): { text: string; secrets: PastedSecretLine[] } | null {
  const edit = textEdit(previous, text)
  if (edit.end - edit.start < 20) return null
  const found = detectPastedSecrets(text.slice(edit.start, edit.end))
  return found && { text: text.slice(0, edit.start) + found.text + text.slice(edit.end), secrets: found.secrets }
}

export class PastedKeys {
  readonly changes = new Listeners()
  private readonly owners = new Map<string, readonly PastedKey[]>()
  private readonly securing = new Set<string>()
  private nextId = 1

  keysFor(ownerKey: string): readonly PastedKey[] {
    return this.owners.get(ownerKey) ?? NO_KEYS
  }

  has(ownerKey: string): boolean {
    return this.owners.has(ownerKey)
  }

  isSecuring(ownerKey: string): boolean {
    return this.securing.has(ownerKey)
  }

  duplicateNames(ownerKey: string): Set<string> {
    return duplicatePastedSecretNames(this.keysFor(ownerKey).map((key) => key.name))
  }

  add(ownerKey: string, secrets: readonly PastedSecretLine[]): void {
    const added = secrets.map((secret) => ({ id: this.nextId++, name: secret.name, value: secret.value, text: secret.text }))
    this.set(ownerKey, [...this.keysFor(ownerKey), ...added])
  }

  rename(ownerKey: string, keyId: number, name: string): void {
    this.set(ownerKey, this.keysFor(ownerKey).map((key) => (key.id === keyId ? { ...key, name } : key)))
  }

  remove(ownerKey: string, keyId: number): PastedKey | null {
    const keys = this.keysFor(ownerKey)
    const removed = keys.find((key) => key.id === keyId) ?? null
    if (removed) this.set(ownerKey, keys.filter((key) => key !== removed))
    return removed
  }

  async secure(ownerKey: string, save: (value: string) => Promise<string>): Promise<{ name: string; file: string }[]> {
    if (this.securing.has(ownerKey)) return []
    this.securing.add(ownerKey)
    this.changes.notify()
    const saved: { name: string; file: string }[] = []
    try {
      for (const key of this.keysFor(ownerKey)) {
        const file = await save(key.value)
        const current = this.keysFor(ownerKey).find((candidate) => candidate.id === key.id)
        if (current && this.remove(ownerKey, key.id)) saved.push({ name: current.name, file })
      }
    } finally {
      this.securing.delete(ownerKey)
      this.changes.notify()
    }
    return saved
  }

  private set(ownerKey: string, keys: readonly PastedKey[]): void {
    if (keys.length) this.owners.set(ownerKey, keys)
    else this.owners.delete(ownerKey)
    this.changes.notify()
  }
}

export const pastedKeys = new PastedKeys()
