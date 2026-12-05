import { userInfo } from 'os'
import { parseUserKey, userKey, type User, type UserId } from '@solus/contracts/user'
import { hostAccount } from './host-account'
import type { HostUserSettings } from './settings'


const NO_HOST_USER_KEY = 'host-owner'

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
  const account = hostAccount.current()
  if (account.kind === 'signed-out') return { id, displayName: localDisplayName() }
  const user: User = { id, displayName: account.displayName ?? account.email ?? localDisplayName() }
  if (account.email) user.email = account.email
  return user
}

export function hostUserKey(): string {
  const id = hostUserId()
  return id ? userKey(id) : NO_HOST_USER_KEY
}

export function isHostUserKey(key: string): boolean {
  return key === hostUserKey()
}

function localDisplayName(): string {
  try {
    return userInfo().username || 'Host owner'
  } catch {
    return 'Host owner'
  }
}

export function cloudAccountOf(key: string): string | null {
  if (isHostUserKey(key)) return hostAccount.accountId()
  const id = parseUserKey(key)
  return id.kind === 'account' ? id.accountId : null
}

export function hostKeyOf(key: string): string {
  return key === hostAccount.accountId() ? hostUserKey() : key
}

export function keyForReader(key: string, isOwnerReading: boolean): string {
  return isOwnerReading || !isHostUserKey(key) ? key : cloudAccountOf(key) ?? key
}

export function cloudKeyOf(key: string): string {
  return isHostUserKey(key) ? cloudAccountOf(key) ?? key : key
}

export function cloudUserIdOf(id: UserId): UserId {
  const accountId = isHostUserKey(userKey(id)) ? hostAccount.accountId() : null
  return accountId ? { kind: 'account', accountId } : id
}
