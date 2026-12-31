import type { SetupAgent } from './types'

export type HostInstallKind = 'desktop' | 'managed' | 'source' | 'cloud' | 'unknown'

export type UpdateCheckState =
  | { kind: 'idle'; reason: string | null }
  | { kind: 'checking' }
  | { kind: 'up-to-date'; checkedAt: number }
  /** `checkError`: the last check failed, and `latestVersion` comes from an earlier one. */
  | { kind: 'available'; latestVersion: string; checkedAt: number; checkError?: string }
  | { kind: 'error'; message: string; latestVersion: string | null; checkedAt: number }

export function updateCheckError(check: UpdateCheckState): string | null {
  if (check.kind === 'error') return check.message
  return check.kind === 'available' ? check.checkError ?? null : null
}

export interface ProviderUpdateStatus {
  agent: SetupAgent
  installedVersion: string | null
  check: UpdateCheckState
  installation?: ProviderInstallation
  update?: ProviderUpdateOperation
}

export interface ProviderInstallation {
  method: 'native' | 'npm' | 'homebrew' | 'winget' | 'external' | 'standalone' | 'override' | 'absent'
  managed: boolean
  path: string | null
  canUpdate: boolean
  remediation: string | null
  source: 'vendor' | 'mirror' | 'npm'
  automatic: boolean
  canSelectManaged?: boolean
  existingPath?: string | null
}

export interface ProviderUpdateOperation {
  operationId?: string
  phase: 'downloading' | 'verifying' | 'waiting' | 'switching' | 'succeeded' | 'failed'
  version: string | null
  message: string | null
  updatedAt: number
}

export function isProviderUpdateActive(operation: ProviderUpdateOperation | undefined): boolean {
  return operation?.phase === 'downloading' || operation?.phase === 'verifying'
    || operation?.phase === 'waiting' || operation?.phase === 'switching'
}

export interface HostUpdateStatus {
  currentVersion: string
  install: HostInstallKind
  remediation: string | null
  releaseUrl: string | null
  check: UpdateCheckState
  serverUpdate?: import('./server-update').ServerUpdateSupport
  providers: ProviderUpdateStatus[]
}
