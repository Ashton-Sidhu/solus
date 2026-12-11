import { sessionCodeObjectKeySchema, type SessionCloudScope } from '@solus/contracts/session-repositories'

export interface ObjectStore {
  readonly storageScope: string
  signedUrl(key: string, access: 'read' | 'write', facts: { bytes: number; sha256: string }): Promise<string>
}

export const OBJECT_URL_TTL_SECONDS = 900

export function sessionCodeKey(scope: SessionCloudScope, sessionId: string, sha256: string): string {
  const key = `sessions/${scope}/${sessionId}/${sha256}`
  if (!sessionCodeObjectKeySchema.safeParse(key).success) throw new Error('Invalid session code key.')
  return key
}

export function encodeUriPart(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
}

export function encodeObjectKey(key: string): string {
  return key.split('/').map(encodeUriPart).join('/')
}
