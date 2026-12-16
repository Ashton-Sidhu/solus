export type PrArtifactFormat = 'markdown' | 'html'

export interface PrArtifact {
  number: number
  name: string
  format: PrArtifactFormat
  author: string | null
  commitOid: string | null
  updatedAt: string | null
  isMine: boolean
}

export interface PrArtifactContent {
  artifact: PrArtifact
  version: number | null
  body: string
}

export interface PrWorkArtifact {
  workId: string
  name: string
}

export interface PrArtifactPublished {
  artifact: PrArtifact
  blockedResources: string[]
}

export const PR_ARTIFACT_NAME_MAX_LENGTH = 231

const VALID_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M} ._-]*[\p{L}\p{N}\p{M}])?$/u

export function prArtifactNameError(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return 'Give the artifact a name.'
  if (trimmed.length > PR_ARTIFACT_NAME_MAX_LENGTH) return `A name has at most ${PR_ARTIFACT_NAME_MAX_LENGTH} characters.`
  if (/^\d+$/.test(trimmed)) return 'A name cannot be only digits.'
  return VALID_NAME.test(trimmed)
    ? null
    : 'Use letters, numbers, spaces, periods, hyphens, and underscores. Start with a letter or a number and end with a letter or a number.'
}

export function prArtifactNameFrom(title: string): string {
  const name = title
    .replace(/[^\p{L}\p{N}\p{M} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, PR_ARTIFACT_NAME_MAX_LENGTH)
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}\p{M}]+$/u, '')
  return prArtifactNameError(name) ? 'Artifact' : name
}

export function prArtifactIsOutdated(artifact: Pick<PrArtifact, 'commitOid'>, headSha: string): boolean {
  return artifact.commitOid !== null && artifact.commitOid !== headSha
}
