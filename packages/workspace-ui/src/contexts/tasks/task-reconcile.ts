import type { IssueEpic, IssuePlacement, IssuePr, IssueSidebarPrLink } from '@solus/contracts/task-types'






export function sameStrings(
  current: readonly string[] | undefined,
  next: readonly string[] | undefined,
): boolean {
  if (current === next) return true
  if (!current || !next || current.length !== next.length) return false
  return current.every((value, index) => value === next[index])
}

export function samePr(current: IssuePr | undefined, next: IssuePr | undefined): boolean {
  if (current === next) return true
  if (!current || !next) return false
  return current.number === next.number && current.url === next.url
}

export function sameEpic(current: IssueEpic | undefined, next: IssueEpic | undefined): boolean {
  if (current === next) return true
  if (!current || !next) return false
  return current.provider === next.provider
    && current.externalId === next.externalId
    && current.url === next.url
    && current.title === next.title
    && current.body === next.body
}

export function samePlacements(
  current: readonly IssuePlacement[],
  next: readonly IssuePlacement[],
): boolean {
  if (current === next) return true
  if (current.length !== next.length) return false
  return current.every((placement, index) =>
    placement.sourceKey === next[index].sourceKey && placement.columnId === next[index].columnId)
}

export function samePrLinks(
  current: readonly IssueSidebarPrLink[] | undefined,
  next: readonly IssueSidebarPrLink[],
): boolean {
  if (!current || current.length !== next.length) return false
  return current.every((link, index) => {
    const candidate = next[index]
    return !!candidate
      && link.number === candidate.number
      && link.url === candidate.url
      && link.title === candidate.title
      && link.targetScope === candidate.targetScope
      && JSON.stringify(link.createdBy) === JSON.stringify(candidate.createdBy)
      && link.originSessionId === candidate.originSessionId
      && link.ownerSessionId === candidate.ownerSessionId
      && link.snapshot?.updatedAt === candidate.snapshot?.updatedAt
      && link.snapshot?.state === candidate.snapshot?.state
  })
}
