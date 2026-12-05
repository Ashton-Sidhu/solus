import type { ResourceRole } from '@solus/contracts/sharing'
import type { SessionRecord } from '@solus/contracts/types'
import { shareRoleLabel } from '@solus/client-core/notifications/presentation'

export interface SessionShare {
  ownerKey: string
  role: ResourceRole
  sharedBy: string | null
  grantedAt: number | null
  lastActivityAt: number
}

export function sessionShareOf(
  record: Pick<SessionRecord, 'ownerKey' | 'role' | 'sharedBy' | 'grantedAt' | 'lastActivityAt'>,
): SessionShare | undefined {
  if (!record.role || record.role === 'owner' || record.role === 'none') return undefined
  return {
    ownerKey: record.ownerKey,
    role: record.role,
    sharedBy: record.sharedBy ?? null,
    grantedAt: record.grantedAt ?? null,
    lastActivityAt: record.lastActivityAt,
  }
}

export function shareRoleText(role: ResourceRole): string {
  return role === 'owner' || role === 'none' ? '' : shareRoleLabel(role)
}

export function shareSortAt(share: SessionShare): number {
  return share.grantedAt ?? share.lastActivityAt
}

export interface NewGrants<T> {
  granted: T[]
  seenUntil: number
}

export interface ShareNotice {
  message: string
  description?: string
}

export function newGrants<T extends { share?: SessionShare }>(
  listed: readonly T[],
  seenUntil: number,
): NewGrants<T> {
  let latest = seenUntil
  const granted = listed.filter((session) => {
    const grantedAt = session.share?.grantedAt
    if (grantedAt == null || grantedAt <= seenUntil) return false
    latest = Math.max(latest, grantedAt)
    return true
  })
  return { granted, seenUntil: latest }
}

export function isUnopenedShare(share: SessionShare | undefined, openedGrantAt: number | undefined): boolean {
  if (share?.grantedAt == null) return false
  return openedGrantAt === undefined || openedGrantAt < share.grantedAt
}

export function shareToast(ownerName: string | null, title: string | null, role: ResourceRole): ShareNotice {
  const named = title ?? 'a session'
  return {
    message: ownerName ? `${ownerName} shared ${named} with you` : `${named} was shared with you`,
    description: shareRoleText(role),
  }
}

export function unopenableSessionNotice(input: {
  isHostConnected: boolean
  ownerName: string | null
  title: string | null
}): ShareNotice {
  if (!input.isHostConnected) {
    return { message: input.ownerName ? `${input.ownerName}'s computer is offline` : "The owner's computer is offline" }
  }
  const description = input.ownerName && input.title
    ? `${input.ownerName} owns ${input.title}. Ask them to share it with you.`
    : 'Ask its owner to share it with you.'
  return { message: "You don't have access to this session", description }
}
