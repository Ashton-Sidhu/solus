

import type { IssueSessionLink, IssueSidebarPrLink } from '@solus/contracts/task-types'

export function mergeSessionLinks(
  linksByHost: ReadonlyMap<string, readonly IssueSessionLink[]>,
  hostOrder: readonly string[],
): IssueSessionLink[] {
  const bySessionId = new Map<string, IssueSessionLink>()
  for (const serverId of orderedHosts(linksByHost, hostOrder)) {
    for (const link of linksByHost.get(serverId) ?? []) {
      if (!bySessionId.has(link.sessionId)) bySessionId.set(link.sessionId, link)
    }
  }
  return [...bySessionId.values()].sort((a, b) => b.linkedAt - a.linkedAt)
}

export function hostOfSessionLink(
  linksByHost: ReadonlyMap<string, readonly IssueSessionLink[]>,
  hostOrder: readonly string[],
  sessionId: string,
): string | undefined {
  return orderedHosts(linksByHost, hostOrder)
    .find((serverId) => linksByHost.get(serverId)?.some((link) => link.sessionId === sessionId))
}

export function mergePrLinks(
  linksByHost: ReadonlyMap<string, readonly IssueSidebarPrLink[]>,
  hostOrder: readonly string[],
): IssueSidebarPrLink[] {
  const byIdentity = new Map<string, IssueSidebarPrLink>()
  for (const serverId of orderedHosts(linksByHost, hostOrder)) {
    for (const link of linksByHost.get(serverId) ?? []) {
      const identity = `${link.targetScope ?? ''}#${link.number}`
      if (!byIdentity.has(identity)) byIdentity.set(identity, link)
    }
  }
  return [...byIdentity.values()]
}

function orderedHosts(byHost: ReadonlyMap<string, unknown>, hostOrder: readonly string[]): string[] {
  const rank = (serverId: string) => {
    const index = hostOrder.indexOf(serverId)
    return index === -1 ? hostOrder.length : index
  }
  return [...byHost.keys()].sort((a, b) => rank(a) - rank(b))
}

export function sessionTasksInOrder<T extends { id: string; sessions: readonly IssueSessionLink[] }>(sessionId: string, tasks: readonly T[]): T[] {
  const rank = (task: T) => {
    const link = task.sessions.find((candidate) => candidate.sessionId === sessionId)
    return { referenced: link?.role === 'referenced' ? 1 : 0, linkedAt: link?.linkedAt ?? Number.MAX_SAFE_INTEGER }
  }
  const ranked = tasks.map((task) => ({ task, ...rank(task) }))
  ranked.sort((a, b) => a.referenced - b.referenced || a.linkedAt - b.linkedAt || a.task.id.localeCompare(b.task.id))
  return ranked.map((entry) => entry.task)
}
