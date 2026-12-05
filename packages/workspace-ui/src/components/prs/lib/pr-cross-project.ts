import type { PullRequest } from '@solus/contracts/providers'
import type { IpcContext } from '@solus/contracts/types'
import type { HostApi } from '@solus/client-core/host-api'
import { hostKey } from '@solus/client-core/host-key'

export interface QualifiedProject {
  serverId: string
  projectRoot: string
  label: string
  api: HostApi
  ctx: IpcContext
  items: PullRequest[]
}

export interface QualifiedPr {
  serverId: string
  projectRoot: string
  label: string
  api: HostApi
  ctx: IpcContext
  pr: PullRequest
}

export function qualifiedPrKey(serverId: string, projectRoot: string, number: number): string {
  return `${hostKey(serverId, projectRoot)}::${number}`
}

export interface PrTarget {
  api: HostApi
  serverId: string
  ctx: IpcContext
}

export interface QualifiedProjectIndex {
  items: PullRequest[]
  byKey: Map<string, QualifiedPr>
  byPr: Map<PullRequest, QualifiedPr>
}

export function flattenQualifiedProjects(projects: QualifiedProject[]): QualifiedProjectIndex {
  const items: PullRequest[] = []
  const byKey = new Map<string, QualifiedPr>()
  const byPr = new Map<PullRequest, QualifiedPr>()
  for (const project of projects) {
    for (const pr of project.items) {
      const qualified: QualifiedPr = {
        serverId: project.serverId,
        projectRoot: project.projectRoot,
        label: project.label,
        api: project.api,
        ctx: project.ctx,
        pr,
      }
      items.push(pr)
      byKey.set(qualifiedPrKey(project.serverId, project.projectRoot, pr.number), qualified)
      byPr.set(pr, qualified)
    }
  }
  return { items, byKey, byPr }
}

export function qualifiedKeyOf(byPr: Map<PullRequest, QualifiedPr>): (pr: PullRequest) => string {
  return (pr) => {
    const qualified = byPr.get(pr)
    return qualified
      ? qualifiedPrKey(qualified.serverId, qualified.projectRoot, pr.number)
      : String(pr.number)
  }
}

export interface PrProjectReach {
  isOnlineCheckout: (serverId: string) => boolean
  apiFor: (serverId: string) => HostApi
  ctxFor: (projectRoot: string) => IpcContext
}

export function prProjectTargets(
  options: readonly { key: string; projectKey: string; serverId: string; label: string }[],
  reach: PrProjectReach,
): { serverId: string; projectRoot: string; label: string; api: HostApi; ctx: IpcContext }[] {
  return options.flatMap((option) => {
    if (!reach.isOnlineCheckout(option.serverId)) return []
    return [{
      serverId: option.serverId,
      projectRoot: option.projectKey,
      label: option.label,
      api: reach.apiFor(option.serverId),
      ctx: reach.ctxFor(option.projectKey),
    }]
  })
}
