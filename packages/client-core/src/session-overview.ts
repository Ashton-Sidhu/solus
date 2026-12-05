import type { ChangedFileStat, TurnSnapshot } from '@solus/contracts/git-types'
import { artifactLinkedAt, type SessionArtifact, type SessionArtifactKind, type SessionArtifacts } from '@solus/contracts/session-artifacts'
import type { TurnSpan } from './session-artifact-chips'
import type { TimelineTurn } from './turn-timeline'


export interface OwnedArtifact {
  artifact: SessionArtifact
  ownerSessionId: string
  startedSessionTitle: string | null
}

export function ownedArtifacts(artifacts: SessionArtifacts, sessionId: string): OwnedArtifact[] {
  return [
    ...artifacts.own.map((artifact) => ({ artifact, ownerSessionId: sessionId, startedSessionTitle: null })),
    ...artifacts.children.flatMap((group) =>
      group.items.map((artifact) => ({
        artifact,
        ownerSessionId: group.sessionId,
        startedSessionTitle: group.title?.trim() || 'Untitled session',
      })),
    ),
  ]
}

export function turnSpanAt(turns: readonly TimelineTurn[], index: number): TurnSpan {
  return { startedAt: turns[index]!.startedAt, nextStartedAt: turns[index + 1]?.startedAt ?? null }
}

export function isInScope(scope: TurnSpan | null, time: number): boolean {
  if (!scope) return true
  return time >= scope.startedAt && (scope.nextStartedAt === null || time < scope.nextStartedAt)
}

export interface ScopedArtifacts {
  pullRequests: OwnedArtifact[]
  items: OwnedArtifact[]
}

const KIND_ORDER = { 'pull-request': 0, issue: 1, work: 2, app: 3, automation: 4, file: 5, image: 6 } satisfies { [Kind in SessionArtifactKind]: number }

export function scopedArtifacts(
  owned: readonly OwnedArtifact[],
  scope: TurnSpan | null,
  matches: (artifact: SessionArtifact) => boolean,
): ScopedArtifacts {
  const shown = owned
    .filter(({ artifact }) => isInScope(scope, artifactLinkedAt(artifact)) && matches(artifact))
    .sort(
      (a, b) =>
        KIND_ORDER[a.artifact.kind] - KIND_ORDER[b.artifact.kind] || artifactLinkedAt(b.artifact) - artifactLinkedAt(a.artifact),
    )
  const firstItem = shown.findIndex(({ artifact }) => artifact.kind !== 'pull-request')
  return firstItem === -1
    ? { pullRequests: shown, items: [] }
    : { pullRequests: shown.slice(0, firstItem), items: shown.slice(firstItem) }
}

export interface LinkSection {
  kind: SessionArtifactKind
  title: string
  items: OwnedArtifact[]
}

const SECTION_TITLES = {
  'pull-request': 'Pull requests',
  issue: 'Issues',
  work: 'Works',
  app: 'Apps',
  automation: 'Automations',
  file: 'Files',
  image: 'Images',
} satisfies { [Kind in SessionArtifactKind]: string }

export function linkSections(scoped: ScopedArtifacts): LinkSection[] {
  const sections: LinkSection[] = []
  for (const owned of [...scoped.pullRequests, ...scoped.items]) {
    const kind = owned.artifact.kind
    const last = sections.at(-1)
    if (last?.kind === kind) last.items.push(owned)
    else sections.push({ kind, title: SECTION_TITLES[kind], items: [owned] })
  }
  return sections
}

export function turnSnapshotIn(snapshots: readonly TurnSnapshot[], scope: TurnSpan): TurnSnapshot | null {
  for (let index = snapshots.length - 1; index >= 0; index--) {
    if (isInScope(scope, snapshots[index]!.timestamp)) return snapshots[index]!
  }
  return null
}

export interface OverviewChange {
  path: string
  additions: number | null
  deletions: number | null
  status: ChangedFileStat['status'] | null
}

export function overviewChanges(stats: readonly ChangedFileStat[], paths: readonly string[]): OverviewChange[] {
  if (stats.length === 0) {
    return paths.map((path) => ({ path, additions: null, deletions: null, status: null }))
  }
  return stats
    .map((stat) => ({ path: stat.path, additions: stat.additions, deletions: stat.deletions, status: stat.status }))
    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions) || a.path.localeCompare(b.path))
}

export function changeTotals(changes: readonly OverviewChange[]): { additions: number; deletions: number } | null {
  if (!changes.some((change) => change.additions !== null)) return null
  return {
    additions: changes.reduce((sum, change) => sum + (change.additions ?? 0), 0),
    deletions: changes.reduce((sum, change) => sum + (change.deletions ?? 0), 0),
  }
}
