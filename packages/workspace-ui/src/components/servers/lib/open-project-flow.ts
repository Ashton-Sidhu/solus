import { hostPathBaseName, joinHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'
import { safeProjectDirName } from '@solus/contracts/project-folder-name'
import { abbreviateHome } from '../../../lib/paths'

export type ProjectSource = 'local' | 'clone' | 'github' | 'new'

export type OpenProjectStep = 'home' | 'browse' | 'destination' | 'cloning'

export interface HostOption {
  id: string
  label: string
  local: boolean
}

export function newProjectPath(parent: string, name: string, platform?: string | null): string | null {
  const trimmed = name.trim()
  return trimmed ? joinHostPath(parent, safeProjectDirName(trimmed), platform) : null
}

export function folderLabel(path: string): string {
  const trimmed = trimTrailingSeparators(path)
  if (abbreviateHome(trimmed) === '~') return 'your home folder'
  return hostPathBaseName(trimmed) || trimmed
}
