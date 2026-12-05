import type { AccountIdentity } from '@solus/contracts/auth/clients'

export function accountInitial(profile: AccountIdentity): string {
  const source = profile.name?.trim() || profile.email.trim()
  return source.charAt(0).toUpperCase() || '?'
}

export type ConsolePage = 'account' | 'organizations'

export function consolePageUrl(consoleUrl: string, page: ConsolePage): string {
  return new URL(`/${page}`, consoleUrl).toString()
}
