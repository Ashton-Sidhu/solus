import type { SessionCloudScope } from '@solus/contracts/session-repositories'

export interface ObjectStore {
  readonly storageScope: string
  signedUrl(key: string, access: 'read' | 'write', facts: { bytes: number; sha256: string }): Promise<string>
}

export const OBJECT_URL_TTL_SECONDS = 900

const SESSION_CODE_KEY = /^sessions\/(?:person|organization):[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*\/[a-f0-9]{64}$/

export function sessionCodeKey(scope: SessionCloudScope, sessionId: string, sha256: string): string {
  const key = `sessions/${scope}/${sessionId}/${sha256}`
  if (!isSessionCodeKey(key)) throw new Error('Invalid session code key.')
  return key
}

export function isSessionCodeKey(key: string): boolean {
  return SESSION_CODE_KEY.test(key)
}

export function encodeUriPart(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
}

export function encodeObjectKey(key: string): string {
  return key.split('/').map(encodeUriPart).join('/')
}
