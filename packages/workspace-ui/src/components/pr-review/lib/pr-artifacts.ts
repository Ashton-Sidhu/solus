import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import type { IssueSidebarPrLink } from '@solus/contracts/task-types'
import type { IssueLink } from '@solus/contracts/task-types'

export interface PrArtifact {
  workId: string
  title: string
  taskId: string
  taskTitle: string
  linkedAt: number
}

export interface PrArtifactSource {
  taskId: string
  taskTitle: string
  links: IssueLink[]
}

const ARTIFACT_LINK = (link: IssueLink) => link.kind === 'work' && link.liveStatus === 'artifact'

export function prArtifactsFrom(sources: PrArtifactSource[]): PrArtifact[] {
  const byWorkId = new Map<string, PrArtifact>()
  for (const source of sources) {
    for (const link of source.links) {
      if (!ARTIFACT_LINK(link) || byWorkId.has(link.targetKey)) continue
      byWorkId.set(link.targetKey, {
        workId: link.targetKey,
        title: link.liveTitle || link.title,
        taskId: source.taskId,
        taskTitle: source.taskTitle,
        linkedAt: link.linkedAt,
      })
    }
  }
  return [...byWorkId.values()]
}

export function taskLinksToPr(
  links: IssueSidebarPrLink[],
  taskServerId: string | null,
  serverId: string,
  prUrl: string | null,
): boolean {
  if (taskServerId !== serverId || !prUrl) return false
  const pr = parseGitHubPullRequestUrl(prUrl)
  if (!pr) return false
  const scope = [pr.baseRepo.host, pr.baseRepo.owner, pr.baseRepo.repo].join('/').toLowerCase()
  return links.some((link) => {
    if (link.number !== pr.number) return false
    if (link.targetScope?.toLowerCase() === scope) return true
    const linked = link.url ? parseGitHubPullRequestUrl(link.url) : null
    return linked?.url.toLowerCase() === pr.url.toLowerCase()
  })
}
