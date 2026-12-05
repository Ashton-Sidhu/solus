import type { LaunchLock } from '@solus/client-core/policy'
import type { ManagedSettingNote } from './managed-setting-note'

export interface LaunchLockNotes {
  binaryPath?: ManagedSettingNote
  homePaths?: ManagedSettingNote
  launchArgs?: ManagedSettingNote
  environment?: ManagedSettingNote
  pinnedVariables: readonly string[]
}

export function launchLockNotes(lock: LaunchLock | null): LaunchLockNotes {
  if (!lock) return { pinnedVariables: [] }
  let said = false
  const note = (locked: boolean): ManagedSettingNote | undefined => {
    if (!locked) return undefined
    const lines = said ? [] : [lock.message]
    said = true
    return { lockedEverywhere: true, lines }
  }
  const pinnedVariables = lock.all ? [] : lock.environment
  return {
    binaryPath: note(lock.all || lock.binaryPath),
    homePaths: note(lock.all),
    launchArgs: note(lock.all || lock.launchArgs),
    environment: lock.all
      ? note(true)
      : pinnedVariables.length > 0 ? { lockedEverywhere: false, lines: [`${said ? '' : `${lock.message} `}Pinned variables: ${pinnedVariables.join(', ')}.`] } : undefined,
    pinnedVariables,
  }
}
