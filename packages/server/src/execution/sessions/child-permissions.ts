import type { PermissionMode } from '@solus/contracts/types'
import { DEFAULT_EXECUTION_PREFERENCES, type ExecutionPreferences } from '@solus/contracts/settings'

export function childPermissionMode(parent: PermissionMode, requested: PermissionMode = parent): PermissionMode {
  if (requested === parent || requested === 'plan' || parent === 'full-access') return requested
  if (requested === 'supervised' && parent !== 'plan') return requested
  throw new Error(`A child cannot change permissions from ${parent} to ${requested}. Only the user can grant more access.`)
}

export function rootPermissionMode(
  policy: { clampMode(mode: PermissionMode): PermissionMode },
  requested: PermissionMode | undefined,
  preferences: Pick<ExecutionPreferences, 'defaultPermissionMode'> | undefined,
): PermissionMode {
  return requested ?? policy.clampMode(preferences?.defaultPermissionMode ?? DEFAULT_EXECUTION_PREFERENCES.defaultPermissionMode)
}
