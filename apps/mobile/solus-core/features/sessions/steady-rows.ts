import type { SessionShellStatus } from '../threads/session-shell'

export const STEADY_ROWS_RELEASE_WINDOW_MS = 250

export interface SteadyRowsInput<Rows> {
  readonly hostId: string
  readonly rows: Rows | null
  readonly sequence: number | null
  readonly status: SessionShellStatus
  readonly generation: number
  readonly isConnecting: boolean
  readonly rowActions: number
}

interface SteadyHost<Rows> {
  readonly shown: Rows | null
  readonly shownSequence: number | null
  readonly shownGeneration: number
  readonly isFollowing: boolean
  readonly hasCaughtUp: boolean
  readonly rowActions: number
}

export interface SteadyRowsState<Rows> {
  readonly hosts: ReadonlyMap<string, SteadyHost<Rows>>
  readonly releaseAt: number | null
}

export function emptySteadyRows<Rows>(): SteadyRowsState<Rows> {
  return { hosts: new Map(), releaseAt: null }
}

export function stepSteadyRows<Rows>(
  previous: SteadyRowsState<Rows>,
  inputs: readonly SteadyRowsInput<Rows>[],
  now: number,
  windowMs = STEADY_ROWS_RELEASE_WINDOW_MS,
): SteadyRowsState<Rows> {
  const hosts = new Map<string, SteadyHost<Rows>>()
  const waiting: SteadyRowsInput<Rows>[] = []
  let othersOweRows = false
  const show = (input: SteadyRowsInput<Rows>, hasCaughtUp: boolean, current: SteadyHost<Rows> | undefined): SteadyHost<Rows> => ({
    shown: input.rows,
    shownSequence: input.sequence,
    shownGeneration: input.generation,
    isFollowing: input.status === 'live',
    hasCaughtUp,
    rowActions: input.status === 'live' || current === undefined ? input.rowActions : current.rowActions,
  })
  const keep = (input: SteadyRowsInput<Rows>, next: SteadyHost<Rows>, current: SteadyHost<Rows> | undefined) => {
    othersOweRows ||= input.status === 'synchronizing' && input.isConnecting && !next.hasCaughtUp
    const isSame = current !== undefined &&
      current.shown === next.shown &&
      current.shownSequence === next.shownSequence &&
      current.shownGeneration === next.shownGeneration &&
      current.isFollowing === next.isFollowing &&
      current.hasCaughtUp === next.hasCaughtUp &&
      current.rowActions === next.rowActions
    hosts.set(input.hostId, isSame ? current : next)
  }
  for (const input of inputs) {
    const current = previous.hosts.get(input.hostId)
    const isSynchronizing = input.status === 'synchronizing'
    if (current === undefined) {
      keep(input, show(input, false, current), current)
      continue
    }
    const hasNewSnapshot = input.generation > current.shownGeneration
    const isLocal = current.shown === null || (input.sequence === current.shownSequence && !hasNewSnapshot)
    const hasUserActed = input.rowActions !== current.rowActions
    if (isLocal || hasUserActed || (input.status === 'live' && current.isFollowing)) {
      keep(input, show(input, isSynchronizing && (current.hasCaughtUp || hasNewSnapshot), current), current)
    } else if (!isSynchronizing || hasNewSnapshot) {
      waiting.push(input)
      hosts.set(input.hostId, current)
    } else {
      keep(input, { ...current, isFollowing: false }, current)
    }
  }
  let releaseAt: number | null = null
  if (waiting.length > 0) {
    releaseAt = previous.releaseAt ?? now + windowMs
    if (!othersOweRows || now >= releaseAt) {
      releaseAt = null
      for (const input of waiting) hosts.set(input.hostId, show(input, input.status === 'synchronizing', hosts.get(input.hostId)))
    }
  }
  const isUnchanged = releaseAt === previous.releaseAt &&
    hosts.size === previous.hosts.size &&
    [...hosts].every(([hostId, host]) => previous.hosts.get(hostId) === host)
  return isUnchanged ? previous : { hosts, releaseAt }
}
