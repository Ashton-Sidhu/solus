
export interface DesktopUpdateRelease {
  version: string
  releaseNotes: string | null
  releaseDate: string | null
}

export type DesktopUpdateState =
  | { kind: 'idle' }
  | { kind: 'manual' }
  | { kind: 'checking' }
  | { kind: 'up-to-date'; checkedAt: number }
  | { kind: 'available'; release: DesktopUpdateRelease }
  | { kind: 'manual-available'; release: DesktopUpdateRelease }
  | { kind: 'downloading'; release: DesktopUpdateRelease; percent: number }
  | { kind: 'ready'; release: DesktopUpdateRelease }
  | { kind: 'error'; message: string; release: DesktopUpdateRelease | null }
  | { kind: 'managed'; message: string }

export interface DesktopUpdateStatus {
  currentVersion: string
  autoDownload: boolean
  extractedAppImage?: boolean
  state: DesktopUpdateState
}
