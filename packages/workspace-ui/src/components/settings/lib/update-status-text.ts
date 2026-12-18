import type { DesktopUpdateState } from '@solus/contracts/desktop-update-types'

export function updateStatusLine(state: DesktopUpdateState): string {
  switch (state.kind) {
    case 'manual':
      return 'Download and install the latest Linux package to update Solus.'
    case 'manual-available':
      return `Solus ${state.release.version} is available. This extracted AppImage needs a manual update. Install the .deb or point your shortcut to the new AppImage file.`
    case 'idle':
      return 'Not checked yet.'
    case 'checking':
      return 'Checking for updates…'
    case 'up-to-date':
      return `Up to date. Last checked ${formatCheckedAt(state.checkedAt)}.`
    case 'available':
      return `Solus ${state.release.version} is available.`
    case 'downloading':
      return `Downloading Solus ${state.release.version}… ${Math.round(state.percent)}%`
    case 'ready':
      return `Solus ${state.release.version} is ready. Restart to finish the update.`
    case 'error':
    case 'managed':
      return state.message
  }
}

export type UpdateCommand = 'check' | 'download' | 'restart'

export function updateCommandFor(state: DesktopUpdateState): { command: UpdateCommand; label: string } | null {
  switch (state.kind) {
    case 'manual':
      return { command: 'download', label: 'Download Linux update' }
    case 'manual-available':
      return { command: 'download', label: 'View downloads' }
    case 'idle':
    case 'up-to-date':
      return { command: 'check', label: 'Check for updates' }
    case 'error':
      return { command: 'check', label: 'Try again' }
    case 'available':
      return { command: 'download', label: 'Download' }
    case 'ready':
      return { command: 'restart', label: 'Restart to update' }
    case 'checking':
    case 'downloading':
    case 'managed':
      return null
  }
}

export function formatCheckedAt(checkedAt: number, now = Date.now()): string {
  const minutes = Math.round((now - checkedAt) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(checkedAt).toLocaleDateString()
}
