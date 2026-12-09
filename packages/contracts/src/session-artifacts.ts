


import type { SessionPullRequestLink } from './session-pull-requests'
import type { SessionIssueLink } from './task-types'
import type { WorkType } from './types'

export interface PullRequestArtifact {
  kind: 'pull-request'
  link: SessionPullRequestLink
}

export interface IssueArtifact {
  kind: 'issue'
  link: SessionIssueLink
}

export interface WorkArtifact {
  kind: 'work'
  workId: string
  title: string
  workType: WorkType
  linkedAt: number
  pinned?: boolean
  updatedAt?: number
  preview?: string
  stills?: ArtifactStills
}

export interface ArtifactStills {
  light: string
  dark: string
}

export interface FileArtifact {
  kind: 'file' | 'image'
  hostId: string
  path: string
  title: string
  linkedAt: number
}

export interface AutomationArtifact {
  kind: 'automation'
  hostId: string
  automationId: string
  title: string
  linkedAt: number
}

export interface AppArtifact {
  kind: 'app'
  hostId: string
  appId: string
  slug: string
  title: string
  linkedAt: number
}

export type SessionArtifact = PullRequestArtifact | IssueArtifact | WorkArtifact | FileArtifact | AutomationArtifact | AppArtifact
export type SessionArtifactKind = SessionArtifact['kind']

export interface SessionArtifactGroup {
  sessionId: string
  title: string | null
  items: SessionArtifact[]
}

export interface SessionArtifacts {
  own: SessionArtifact[]
  children: SessionArtifactGroup[]
}

export function artifactLinkedAt(artifact: SessionArtifact): number {
  return artifact.kind === 'pull-request' || artifact.kind === 'issue' ? artifact.link.linkedAt : artifact.linkedAt
}

export function allSessionArtifacts(artifacts: SessionArtifacts): SessionArtifact[] {
  return [...artifacts.own, ...artifacts.children.flatMap((group) => group.items)]
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'svg', 'bmp', 'avif', 'heic'])

export function isImagePath(path: string): boolean {
  const dot = path.lastIndexOf('.')
  if (dot === -1) return false
  return IMAGE_EXTENSIONS.has(path.slice(dot + 1).toLowerCase())
}
