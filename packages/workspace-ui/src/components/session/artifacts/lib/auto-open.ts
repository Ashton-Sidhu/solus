import type { SessionArtifactsChange } from '../../../../contexts/sessions/session-artifacts.store.svelte'

export function shouldOpenArtifacts(previous: number | null, next: number, enabled: boolean): boolean {
  return enabled && previous !== null && next > previous
}

export function opensBehindNewestItem(newestKey: string | null): boolean {
  return newestKey?.startsWith('app:') === true
}

export const HIGHLIGHT_WINDOW_MS = 4000

export function highlightedArtifactKey(change: SessionArtifactsChange | null, now: number): string | null {
  if (!change?.newestKey || change.previousCount === null || change.count <= change.previousCount) return null
  return now - change.seenAt <= HIGHLIGHT_WINDOW_MS ? change.newestKey : null
}
