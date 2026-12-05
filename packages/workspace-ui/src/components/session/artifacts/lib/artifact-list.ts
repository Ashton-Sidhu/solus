import type { FileArtifact, SessionArtifact, SessionArtifactKind } from '@solus/contracts/session-artifacts'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import type { WorkType } from '@solus/contracts/types'
import { hostPathBaseName, relativeHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'
import type { RouteParams } from '../../../../contexts/workspace/routing/route-registry'

const KIND_LABELS = {
  'pull-request': 'Pull request',
  issue: 'Issue',
  file: 'File',
  image: 'Image',
  automation: 'Automation',
  app: 'App',
} satisfies { [Kind in Exclude<SessionArtifactKind, 'work'>]: string }

const WORK_TYPE_LABELS = {
  doc: 'Doc',
  slides: 'Slides',
  artifact: 'Artifact',
} satisfies { [Type in WorkType]: string }

export function artifactMatchesQuery(artifact: SessionArtifact, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [artifactTitle(artifact), artifactTooltip(artifact), artifactKindLabel(artifact)].some((text) =>
    text.toLowerCase().includes(needle),
  )
}

export function artifactTitle(artifact: SessionArtifact): string {
  switch (artifact.kind) {
    case 'pull-request':
      return artifact.link.title || `#${artifact.link.number}`
    case 'issue':
      return artifact.link.title
    case 'file':
    case 'image':
      return hostPathBaseName(artifact.path) || artifact.title
    case 'work':
    case 'automation':
    case 'app':
      return artifact.title || 'Untitled'
  }
}

export function artifactTooltip(artifact: SessionArtifact): string {
  switch (artifact.kind) {
    case 'pull-request':
      return `${artifact.link.repository}#${artifact.link.number}${artifact.link.title ? ` · ${artifact.link.title}` : ''}`
    case 'issue':
      return artifact.link.reference ? `${artifact.link.reference} · ${artifact.link.title}` : artifact.link.title
    case 'file':
    case 'image':
      return artifact.path
    case 'work':
    case 'automation':
    case 'app':
      return artifactTitle(artifact)
  }
}

const PAGE_HEADING_MAX = 80

export interface WorkPagePreview {
  heading: string
  paragraphs: string[]
}

export function workPagePreview(title: string, preview: string | undefined): WorkPagePreview {
  const lines = (preview ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
  const first = lines[0]
  if (first && first.length <= PAGE_HEADING_MAX) return { heading: first, paragraphs: lines.slice(1) }
  return { heading: title, paragraphs: lines }
}

export type PullRequestArtifactState = 'open' | 'draft' | 'merged' | 'closed' | 'missing'

export function pullRequestState(link: SessionPullRequestLink): PullRequestArtifactState | null {
  if (link.missing) return 'missing'
  const snapshot = link.snapshot
  if (!snapshot) return null
  if (snapshot.state === 'open' && snapshot.draft) return 'draft'
  return snapshot.state
}

export function artifactKindLabel(artifact: SessionArtifact): string {
  return artifact.kind === 'work' ? WORK_TYPE_LABELS[artifact.workType] : KIND_LABELS[artifact.kind]
}

const PULL_REQUEST_STATE_LABELS = {
  open: 'Open pull request',
  draft: 'Draft pull request',
  merged: 'Merged pull request',
  closed: 'Closed pull request',
  missing: 'Pull request not found',
} satisfies { [State in PullRequestArtifactState]: string }

export function artifactIconLabel(artifact: SessionArtifact): string {
  if (artifact.kind !== 'pull-request') return artifactKindLabel(artifact)
  const state = pullRequestState(artifact.link)
  return state ? PULL_REQUEST_STATE_LABELS[state] : KIND_LABELS['pull-request']
}

export function artifactDetail(artifact: SessionArtifact): string | null {
  switch (artifact.kind) {
    case 'pull-request':
      return `${artifact.link.repository} #${artifact.link.number}`
    case 'issue':
      return [artifact.link.reference, artifact.link.state?.name].filter(Boolean).join(' · ') || null
    case 'file':
    case 'image': {
      const path = trimTrailingSeparators(artifact.path)
      const folder = trimTrailingSeparators(path.slice(0, path.length - hostPathBaseName(path).length))
      return folder || null
    }
    case 'work':
    case 'automation':
    case 'app':
      return null
  }
}



export function fileRouteParams(artifact: FileArtifact, serverId: string, projectRoot: string | null): RouteParams['files'] {
  const relative = projectRoot ? relativeHostPath(projectRoot, artifact.path) : null
  if (projectRoot && relative) return { serverId, cwd: projectRoot, path: relative }
  const path = trimTrailingSeparators(artifact.path)
  const name = hostPathBaseName(path)
  const folder = trimTrailingSeparators(path.slice(0, path.length - name.length)) || path.slice(0, 1) || '/'
  return { serverId, cwd: folder, path: name }
}


export const LINK_ROWS_INITIAL_COUNT = 6
export const LINK_ROWS_PAGE_COUNT = 12

export function shownLinkRowCount(total: number, opened: number, query: string): number {
  return query.trim() ? total : Math.min(total, opened)
}
