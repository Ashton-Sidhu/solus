import type { HostEventMap } from '@solus/contracts/host-events'
import { isSessionBusyStatus } from '@solus/contracts/types'
import { onSessionRecordDeleted } from '../../data/sessions/session-records'
import { onSessionStateChanged } from '../../data/sessions/session-lifecycle'
import { onSessionViewChanged } from '../../data/sessions/session-states'
import { createLogger } from '../../logger'
import type { SessionRuntime } from '../session-runtime'
import type { Turn } from './turns'

const log = createLogger('SessionRuntime', 'session-command-cleanup.ts')

export function watchSessionCommandCleanup(rt: SessionRuntime): () => void {
  // A personal list change can only retire that person's commands. Shared settlement
  // and deletion apply to the whole session. Never carry a request into a new turn.
  const pending = new WeakMap<Turn, Map<string | null, number | null>>()
  const deletedTurns = new WeakSet<Turn>()

  function release(sessionId: string, personKey: string | null, deleted = false): void {
    const tasks = rt.backgroundTasks.tasksOf(sessionId).filter(task =>
      task.kind === 'command' && (deleted || (task.awaitable && !task.awaited)) &&
      (personKey === null || task.personKey === personKey))
    if (tasks.length) void rt.stopTrackedTasks(sessionId, tasks).catch(error => {
      log.warn('session_command_cleanup_failed', { sessionId, error: String(error) })
    })
    for (const backend of rt.backends.values()) backend.releaseIdleCommands?.(sessionId, personKey)
  }

  function request(sessionId: string, personKey: string | null, expiresAt: number | null = null): void {
    const turn = rt.turns.current(sessionId)
    if (!turn || (!rt.statuses.isSessionBusy(sessionId) && rt.statuses.liveSessionStatus(sessionId) !== 'background')) {
      return release(sessionId, personKey)
    }
    const owners = pending.get(turn) ?? new Map<string | null, number | null>()
    owners.set(personKey, expiresAt)
    pending.set(turn, owners)
  }

  function cancel(sessionId: string, personKey: string | null): void {
    const turn = rt.turns.current(sessionId)
    if (turn) pending.get(turn)?.delete(personKey)
  }

  function statusChanged({ sessionId, status }: HostEventMap['session.statusChanged']): void {
    if (isSessionBusyStatus(status)) return
    const turn = rt.turns.current(sessionId)
    if (!turn) return
    if (deletedTurns.delete(turn)) return release(sessionId, null, true)
    if (status === 'background') return
    const owners = pending.get(turn)
    if (!owners) return
    pending.delete(turn)
    if (owners.has(null)) return release(sessionId, null)
    for (const [owner, expiresAt] of owners) {
      if (expiresAt === null || expiresAt > Date.now()) release(sessionId, owner)
    }
  }

  const offView = onSessionViewChanged(({ sessionId, personKey, view }, action) => {
    const snoozed = view.snoozedUntil !== null && view.snoozedUntil > Date.now()
    const closed = view.settledAt !== null || view.archivedAt !== null
    if (!closed && !snoozed) return cancel(sessionId, personKey)
    const expiresAt = closed ? null : view.snoozedUntil
    if (action === 'complete' || action === 'archive' || (action === 'snooze' && snoozed)) {
      request(sessionId, personKey, expiresAt)
    } else {
      const turn = rt.turns.current(sessionId)
      const owners = turn && pending.get(turn)
      if (owners?.has(personKey)) owners.set(personKey, expiresAt)
    }
  })
  const offState = onSessionStateChanged((sessionId, state, justSettled) => {
    if (justSettled) request(sessionId, null)
    else if (state.settledAt === null) cancel(sessionId, null)
  })
  const offDelete = onSessionRecordDeleted(sessionId => {
    const turn = rt.turns.current(sessionId)
    if (turn) {
      pending.delete(turn)
      // Some providers first report their background terminals as the turn ends.
      if (!turn.isSettled) deletedTurns.add(turn)
    }
    release(sessionId, null, true)
  })
  rt.on('session-status', statusChanged)
  return () => {
    offView()
    offState()
    offDelete()
    rt.off('session-status', statusChanged)
  }
}
