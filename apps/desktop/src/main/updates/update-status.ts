import type { DesktopUpdateRelease, DesktopUpdateState } from '@solus/contracts/desktop-update-types'

export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'not-available'; at: number }
  | { type: 'available' | 'manual-available'; release: DesktopUpdateRelease }
  | { type: 'download-started' }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; release: DesktopUpdateRelease }
  | { type: 'check-error'; message: string }
  | { type: 'error'; message: string }

function releaseOf(state: DesktopUpdateState): DesktopUpdateRelease | null {
  return 'release' in state ? state.release : null
}

export function reduceUpdateState(state: DesktopUpdateState, event: UpdateEvent): DesktopUpdateState {
  if (state.kind === 'ready' || state.kind === 'manual' || state.kind === 'managed') return state

  const offered = state.kind === 'available' || state.kind === 'manual-available'
  if (state.kind === 'manual-available' && ['download-started', 'progress', 'downloaded'].includes(event.type)) return state

  switch (event.type) {
    case 'checking':
      return offered ? state : { kind: 'checking' }
    case 'not-available':
      return { kind: 'up-to-date', checkedAt: event.at }
    case 'available':
    case 'manual-available':
      return { kind: event.type, release: event.release }
    case 'download-started': {
      const release = releaseOf(state)
      return release ? { kind: 'downloading', release, percent: 0 } : state
    }
    case 'progress': {
      const release = releaseOf(state)
      return release ? { kind: 'downloading', release, percent: event.percent } : state
    }
    case 'downloaded':
      return { kind: 'ready', release: event.release }
    case 'check-error':
      if (offered) return state
      return { kind: 'error', message: event.message, release: releaseOf(state) }
    case 'error':
      return { kind: 'error', message: event.message, release: releaseOf(state) }
  }
}

export function releaseFromUpdateInfo(info: {
  version: string
  releaseNotes?: string | Array<{ version: string; note: string | null }> | null
  releaseDate?: string
}): DesktopUpdateRelease {
  const notes = Array.isArray(info.releaseNotes)
    ? info.releaseNotes.map((entry) => entry.note ?? '').filter(Boolean).join('\n\n')
    : info.releaseNotes ?? ''
  return {
    version: info.version,
    releaseNotes: notes.trim() ? notes : null,
    releaseDate: info.releaseDate ?? null,
  }
}
