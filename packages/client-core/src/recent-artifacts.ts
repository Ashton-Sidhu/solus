import { artifactLinkedAt, type SessionArtifact, type SessionArtifactKind } from '@solus/contracts/session-artifacts'
import { notificationAge } from './notifications/presentation'
import type { OwnedArtifact } from './session-overview'


export type RecentArtifactActivity = 'opened' | 'linked'

export interface RecentItem {
  artifact: SessionArtifact
  pinned: boolean
  activity: RecentArtifactActivity
  at: number
}

export interface RecentArtifact extends RecentItem {
  owned: OwnedArtifact
}

const SHOWN_KINDS: ReadonlySet<SessionArtifactKind> = new Set(['work', 'app', 'file', 'image'])

export const RECENT_ARTIFACT_LIMIT = 12

export function recentArtifacts(
  owned: readonly OwnedArtifact[],
  openedAt: (artifact: SessionArtifact) => number | null,
  limit = RECENT_ARTIFACT_LIMIT,
): RecentArtifact[] {
  const seen = new Set<string>()
  const row: RecentArtifact[] = []
  for (const entry of owned) {
    const { artifact } = entry
    if (!SHOWN_KINDS.has(artifact.kind)) continue
    const key = recentArtifactKey(artifact)
    if (seen.has(key)) continue
    seen.add(key)
    const opened = openedAt(artifact)
    row.push({
      owned: entry,
      artifact,
      pinned: artifact.kind === 'work' && artifact.pinned === true,
      activity: opened === null ? 'linked' : 'opened',
      at: opened ?? artifactLinkedAt(artifact),
    })
  }
  const isOpened = (item: RecentArtifact) => Number(item.activity === 'opened')
  return row.sort((a, b) => isOpened(b) - isOpened(a) || b.at - a.at).slice(0, limit)
}

export function recentArtifactKey(artifact: SessionArtifact): string {
  switch (artifact.kind) {
    case 'pull-request': return `pull-request:${artifact.link.url}`
    case 'issue': return `issue:${artifact.link.issueId}`
    case 'work': return `work:${artifact.workId}`
    case 'file':
    case 'image': return `${artifact.kind}:${artifact.hostId}:${artifact.path}`
    case 'automation': return `automation:${artifact.hostId}:${artifact.automationId}`
    case 'app': return `app:${artifact.hostId}:${artifact.appId}`
  }
}

const ACTIVITY_WORD = { opened: 'Opened', linked: 'Added' } as const satisfies { [activity in RecentArtifactActivity]: string }

export function recentArtifactAge(item: RecentItem, now: number): string {
  return notificationAge(item.at, now)
}

export function recentArtifactTimeLabel(item: RecentItem, now: number): string {
  const age = recentArtifactAge(item, now)
  return `${ACTIVITY_WORD[item.activity]} ${age === 'now' ? 'now' : /^\d+[mhd]$/.test(age) ? `${age} ago` : `on ${age}`}`
}

export function recentArtifactAccessibilityLabel(title: string, item: RecentItem, now: number): string {
  return `${title}, ${recentArtifactTimeLabel(item, now).toLowerCase()}${item.pinned ? ', pinned' : ''}`
}
