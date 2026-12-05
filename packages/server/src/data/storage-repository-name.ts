import { createHash } from 'node:crypto'


export type StorageRepositoryKind = 'work' | 'session'

export function storageRepositoryName(kind: StorageRepositoryKind, owner: string, id: string): string {
  return `${kind}-${createHash('sha256').update(JSON.stringify([owner, id])).digest('hex').slice(0, 48)}`
}

export function isStorageRepositoryName(name: string, kind?: StorageRepositoryKind): boolean {
  const match = /^(work|session)-[a-f0-9]{48}$/.exec(name)
  return match !== null && (kind === undefined || match[1] === kind)
}
