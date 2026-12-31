import type { ShareList, SharedSessionLink, SharedSessionLinks } from '@solus/contracts/sharing'

const LONGEST_TIMEOUT_MS = 2 ** 31 - 1

export function linkExpiryValue(expiresAt: number | null, now: number): string {
  if (expiresAt === null) return 'Never'
  const left = expiresAt - now
  if (left <= 0) return 'Expired'
  const hours = Math.round(left / (60 * 60 * 1000))
  if (hours < 1) return 'In under 1 hour'
  if (hours < 48) return `In ${hours} ${hours === 1 ? 'hour' : 'hours'}`
  return `In ${Math.round(hours / 24)} days`
}

export function linkExpiryLabel(expiresAt: number | null, now: number): string {
  const value = linkExpiryValue(expiresAt, now)
  if (value === 'Never') return 'Never expires'
  if (value === 'Expired') return value
  return `Expires ${value.charAt(0).toLowerCase()}${value.slice(1)}`
}

export function linkSettingsSummary(link: NonNullable<ShareList['link']>, now: number): string {
  const expiry = linkExpiryLabel(link.expiresAt, now)
  if (link.role !== 'custom') return expiry
  const count = link.actions?.length ?? 0
  return `${count} ${count === 1 ? 'permission' : 'permissions'} · ${expiry.charAt(0).toLowerCase()}${expiry.slice(1)}`
}

export function sharedSessionTitle(link: SharedSessionLink): string {
  return link.title?.trim() || 'Untitled session'
}

/** The host sends no event when a link expires, so a list on screen reads again at this delay. */
export function sharedSessionsRefreshDelay(shared: SharedSessionLinks): number | null {
  return shared.nextEndInMs === null ? null : Math.min(shared.nextEndInMs, LONGEST_TIMEOUT_MS)
}
