import type { UpdateCheckState } from '@solus/contracts/host-update-types'
import { compareVersions } from '@solus/contracts/version'

export function checkResult(current: string, latest: string, now: number): UpdateCheckState {
  return compareVersions(current, latest) < 0
    ? { kind: 'available', latestVersion: latest, checkedAt: now }
    : { kind: 'up-to-date', checkedAt: now }
}
