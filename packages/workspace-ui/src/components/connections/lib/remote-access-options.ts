import type { RemoteAccessMode } from '@solus/contracts/host-api'

export const REMOTE_ACCESS_OPTIONS: ReadonlyArray<{ value: RemoteAccessMode; label: string }> = [
  { value: 'private', label: 'Private networks only' },
  { value: 'any', label: 'Anyone who can reach this host' },
]
