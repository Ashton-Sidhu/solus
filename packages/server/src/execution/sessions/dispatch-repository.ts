import type { DispatchMemberFolder, DispatchRepository } from '@solus/contracts/types'
import type { Principal } from '../../admission/principal'

export interface RepositoryRun {
  repository: DispatchRepository
  deviceId?: string
}

export interface ProjectCopyRun {
  members: DispatchMemberFolder[]
  deviceId?: string
}

export interface RepositoryProgress {
  onOutput(line: string, isProgress: boolean): void
  signal: AbortSignal
}

export type PrepareDispatchCheckout = (
  repository: DispatchRepository,
  caller: { principal: Principal; deviceId?: string },
  progress: RepositoryProgress,
  mode?: 'repository',
) => Promise<string>

export type DispatchCheckoutPathOf = (
  repository: DispatchRepository,
  caller: { principal: Principal; deviceId?: string },
) => Promise<string>

export function progressPercent(line: string): number | null {
  const matches = [...line.matchAll(/(\d{1,3})%/g)]
  const last = matches.at(-1)
  if (!last) return null
  const percent = Number(last[1])
  return percent <= 100 ? percent : null
}

export function progressThrottle(intervalMs: number, now: () => number = Date.now): () => boolean {
  let lastAt = -Infinity
  return () => {
    const at = now()
    if (at - lastAt < intervalMs) return false
    lastAt = at
    return true
  }
}
