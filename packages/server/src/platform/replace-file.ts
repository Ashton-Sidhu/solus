import { renameSync, rmSync, writeFileSync } from 'fs'
import { renameRetryingSync } from './rename-retry'

/** Saves a private file as a whole: a crash or a full disk leaves the old file, never a part of the new one. */
export function replaceFile(path: string, data: string | Buffer): void {
  const temporary = `${path}.tmp`
  try {
    writeFileSync(temporary, data, { mode: 0o600, flush: true })
    renameRetryingSync(temporary, path)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

/** Renames a file that cannot be parsed, so that the next save does not destroy it. Returns its new path. */
export function setAsideDamaged(path: string): string {
  const kept = `${path}.damaged-${Date.now()}`
  renameSync(path, kept)
  return kept
}
