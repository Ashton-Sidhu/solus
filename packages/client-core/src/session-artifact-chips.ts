import { hostPathBaseName } from '@solus/contracts/host-path'
import { artifactLinkedAt, type SessionArtifact, type SessionArtifactKind, type SessionArtifacts } from '@solus/contracts/session-artifacts'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import type { SessionIssueLink } from '@solus/contracts/task-types'

export type ArtifactChipTone = 'pull-request' | 'issue' | 'written' | 'drawn' | 'file' | 'image' | 'automation' | 'app'

export type PullRequestChipState = 'open' | 'draft' | 'merged' | 'closed' | 'missing'

export interface ArtifactChip {
  tone: ArtifactChipTone
  label: string
  note: string | null
  pullRequestState: PullRequestChipState | null
  artifact: SessionArtifact
}

export interface ArtifactChipTotal {
  kind: SessionArtifactKind
  tone: ArtifactChipTone
  count: number
  label: string
  pullRequestState: PullRequestChipState | null
}

export interface CardChips {
  shown: ArtifactChip[]
  hiddenCount: number
}

export const MAX_CARD_CHIPS = 4

const KIND_ORDER: readonly SessionArtifactKind[] = ['pull-request', 'issue', 'work', 'app', 'file', 'image', 'automation']

const KIND_NOUN = {
  'pull-request': ['PR', 'PRs'],
  issue: ['issue', 'issues'],
  work: ['work', 'works'],
  file: ['file', 'files'],
  image: ['image', 'images'],
  automation: ['automation', 'automations'],
  app: ['app', 'apps'],
} as const satisfies { [Kind in SessionArtifactKind]: readonly [string, string] }

const STATE_NOTE = {
  open: 'Open',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
  missing: 'Missing',
} as const satisfies { [State in PullRequestChipState]: string }

const STATE_RANK: readonly PullRequestChipState[] = ['open', 'draft', 'merged', 'closed', 'missing']

export function pullRequestChipState(link: SessionPullRequestLink): PullRequestChipState | null {
  if (link.missing) return 'missing'
  const snapshot = link.snapshot
  if (!snapshot) return null
  if (snapshot.state === 'open' && snapshot.draft) return 'draft'
  return snapshot.state
}

function issueChipLabel(link: SessionIssueLink): string {
  const reference = link.reference
  if (!reference) return link.title
  const hash = reference.lastIndexOf('#')
  return hash > 0 ? reference.slice(hash) : reference
}

function toneOf(artifact: SessionArtifact): ArtifactChipTone {
  switch (artifact.kind) {
    case 'work':
      return artifact.workType === 'doc' || artifact.workType === 'slides' ? 'written' : 'drawn'
    case 'pull-request':
    case 'issue':
    case 'file':
    case 'image':
    case 'automation':
    case 'app':
      return artifact.kind
  }
}

export function artifactChip(artifact: SessionArtifact): ArtifactChip {
  switch (artifact.kind) {
    case 'pull-request': {
      const state = pullRequestChipState(artifact.link)
      return {
        tone: 'pull-request',
        label: `#${artifact.link.number}`,
        note: state ? STATE_NOTE[state] : null,
        pullRequestState: state,
        artifact,
      }
    }
    case 'issue': {
      const { link } = artifact
      return { tone: 'issue', label: issueChipLabel(link), note: link.state?.name ?? null, pullRequestState: null, artifact }
    }
    case 'file':
    case 'image':
      return { tone: artifact.kind, label: hostPathBaseName(artifact.path) || artifact.title, note: null, pullRequestState: null, artifact }
    case 'work':
    case 'automation':
    case 'app':
      return { tone: toneOf(artifact), label: artifact.title || 'Untitled', note: null, pullRequestState: null, artifact }
  }
}

export function sessionArtifactItems(
  artifacts: SessionArtifacts | null,
  ownerSessionId: string,
  sessionId: string,
): readonly SessionArtifact[] | null {
  if (!artifacts) return null
  if (ownerSessionId === sessionId) return artifacts.own
  return artifacts.children.find((group) => group.sessionId === sessionId)?.items ?? null
}

export interface TurnSpan {
  startedAt: number
  nextStartedAt: number | null
}

function galleryPath(href: string): string {
  const path = href.replace(/^file:\/\//, '').replace(/^\.\//, '').split(/[?#]/, 1)[0]!.replaceAll('\\', '/')
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

function isInGallery(path: string, galleryHrefs: readonly string[]): boolean {
  const linked = path.replaceAll('\\', '/')
  return galleryHrefs.some((href) => {
    const shown = galleryPath(href)
    return linked === shown || linked.endsWith(`/${shown}`)
  })
}

export function turnArtifacts(
  items: readonly SessionArtifact[],
  span: TurnSpan,
  galleryHrefs: () => readonly string[],
): SessionArtifact[] {
  const linked = items.filter((item) => {
    const linkedAt = artifactLinkedAt(item)
    return linkedAt >= span.startedAt && (span.nextStartedAt === null || linkedAt < span.nextStartedAt)
  })
  if (!linked.some((item) => item.kind === 'image')) return linked
  const hrefs = galleryHrefs()
  return linked.filter((item) => item.kind !== 'image' || !isInGallery(item.path, hrefs))
}

export function cardChips(items: readonly SessionArtifact[], max = MAX_CARD_CHIPS): CardChips {
  const fits = items.length <= max + 1
  return {
    shown: (fits ? items : items.slice(0, max)).map(artifactChip),
    hiddenCount: fits ? 0 : items.length - max,
  }
}

export function chipTotals(itemLists: readonly (readonly SessionArtifact[])[]): ArtifactChipTotal[] {
  const items = itemLists.flat()
  const totals: ArtifactChipTotal[] = []
  for (const kind of KIND_ORDER) {
    const ofKind = items.filter((item) => item.kind === kind)
    if (ofKind.length === 0) continue
    const [singular, plural] = KIND_NOUN[kind]
    const states = ofKind.flatMap((item) => (item.kind === 'pull-request' ? [pullRequestChipState(item.link)] : []))
    totals.push({
      kind,
      tone: toneOf(ofKind[0]!),
      count: ofKind.length,
      label: `${ofKind.length} ${ofKind.length === 1 ? singular : plural}`,
      pullRequestState: STATE_RANK.find((state) => states.includes(state)) ?? null,
    })
  }
  return totals
}
