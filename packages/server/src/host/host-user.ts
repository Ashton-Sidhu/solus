import { userInfo } from 'os'
import { parseUserKey, userKey, type User, type UserId } from '@solus/contracts/user'
import type { HostUserSettings } from './settings'


const LEGACY_HOST_OWNER_KEY = 'host-owner'

let current: HostUserSettings | null = null

export function currentHostUser(): HostUserSettings | null {
  return current
}

export function useHostUser(settings: HostUserSettings | null): void {
  current = settings
}

export function hostUserId(): UserId | null {
  return current ? { kind: 'local', localId: current.localId } : null
}

export function hostUser(): User | null {
  const id = hostUserId()
  if (!id || !current) return null
  if (!current.account) return { id, displayName: localDisplayName() }
  const user: User = { id, displayName: current.account.displayName ?? current.account.email ?? localDisplayName() }
  if (current.account.email) user.email = current.account.email
  return user
}

export function hostUserKey(): string {
  const id = hostUserId()
  return id ? userKey(id) : LEGACY_HOST_OWNER_KEY
}

export function isHostUserKey(key: string): boolean {
  return key === LEGACY_HOST_OWNER_KEY || key === hostUserKey()
}

function localDisplayName(): string {
  try {
    return userInfo().username || 'Host owner'
  } catch {
    return 'Host owner'
  }
}

export function cloudAccountOf(key: string): string | null {
  if (isHostUserKey(key)) return current?.account?.accountId ?? null
  const id = parseUserKey(key)
  return id.kind === 'account' ? id.accountId : null
}

export function hostKeyOf(key: string): string {
  return current?.account && key === current.account.accountId ? hostUserKey() : key
}

export function keyForReader(key: string, isOwnerReading: boolean): string {
  return isOwnerReading || !isHostUserKey(key) ? key : cloudAccountOf(key) ?? key
}

export function cloudKeyOf(key: string): string {
  return isHostUserKey(key) ? cloudAccountOf(key) ?? key : key
}

export function cloudUserIdOf(id: UserId): UserId {
  const accountId = isHostUserKey(userKey(id)) ? current?.account?.accountId : undefined
  return accountId ? { kind: 'account', accountId } : id
}
