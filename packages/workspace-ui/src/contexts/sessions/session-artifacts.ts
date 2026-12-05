import { allSessionArtifacts, type SessionArtifact, type SessionArtifacts } from '@solus/contracts/session-artifacts'

export function artifactKey(artifact: SessionArtifact): string {
  switch (artifact.kind) {
    case 'pull-request':
      return `pull-request:${artifact.link.repository}#${artifact.link.number}`
    case 'issue':
      return `issue:${artifact.link.issueId}`
    case 'work':
      return `work:${artifact.workId}`
    case 'file':
    case 'image':
      return `${artifact.kind}:${artifact.hostId}:${artifact.path}`
    case 'automation':
      return `automation:${artifact.hostId}:${artifact.automationId}`
    case 'app':
      return `app:${artifact.hostId}:${artifact.appId}`
  }
}

export function artifactLinkedAt(artifact: SessionArtifact): number {
  return artifact.kind === 'pull-request' || artifact.kind === 'issue' ? artifact.link.linkedAt : artifact.linkedAt
}

export function newestAddedKey(previous: SessionArtifacts, next: SessionArtifacts): string | null {
  const held = new Set(allSessionArtifacts(previous).map(artifactKey))
  let newest: SessionArtifact | null = null
  for (const artifact of allSessionArtifacts(next)) {
    if (held.has(artifactKey(artifact))) continue
    if (!newest || artifactLinkedAt(artifact) > artifactLinkedAt(newest)) newest = artifact
  }
  return newest ? artifactKey(newest) : null
}

export function listsSession(owner: string, artifacts: SessionArtifacts | undefined, sessionId: string): boolean {
  return owner === sessionId || !!artifacts?.children.some((group) => group.sessionId === sessionId)
}

export function listsWork(artifacts: SessionArtifacts | undefined, workId: string): boolean {
  return !!artifacts && allSessionArtifacts(artifacts).some((artifact) => artifact.kind === 'work' && artifact.workId === workId)
}
