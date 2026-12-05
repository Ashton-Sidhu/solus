import type { AppActivityEvent, AppActivityKind, AppSignalOccurredEvent, AppSignalOccurrence, AppsChangedEvent } from '@solus/contracts/apps'
import { createLogger } from '../logger'

const log = createLogger('apps', 'app-events.ts')


type Listener<T> = (event: T) => void

const changedListeners = new Set<Listener<AppsChangedEvent>>()
const dataListeners = new Set<Listener<{ appId: string }>>()

function notify<T>(listeners: Set<Listener<T>>, event: T, name: string): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (err) {
      log.error('app_listener_failed', { event: name, error: err instanceof Error ? err.message : String(err) })
    }
  }
}

export function onAppsChanged(listener: Listener<AppsChangedEvent>): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}

export function emitAppsChanged(event: AppsChangedEvent): void {
  notify(changedListeners, event, 'apps.changed')
}

export function onAppDataChanged(listener: Listener<{ appId: string }>): () => void {
  dataListeners.add(listener)
  return () => dataListeners.delete(listener)
}

export function emitAppDataChanged(appId: string): void {
  notify(dataListeners, { appId }, 'apps.dataChanged')
}


const signalListeners = new Set<Listener<AppSignalOccurredEvent>>()

export function onAppSignalOccurred(listener: Listener<AppSignalOccurredEvent>): () => void {
  signalListeners.add(listener)
  return () => signalListeners.delete(listener)
}

export function emitAppSignalOccurred(appId: string, occurrence: AppSignalOccurrence): void {
  notify(signalListeners, { appId, occurrence }, 'apps.signalOccurred')
}


const ACTIVITY_WAIT_MS = 500
const activityListeners = new Set<Listener<AppActivityEvent>>()
const waitingActivity = new Map<string, Set<AppActivityKind>>()
let activityTimer: ReturnType<typeof setTimeout> | null = null

export function onAppActivity(listener: Listener<AppActivityEvent>): () => void {
  activityListeners.add(listener)
  return () => activityListeners.delete(listener)
}

export function emitAppActivity(appId: string, kind: AppActivityKind): void {
  const kinds = waitingActivity.get(appId) ?? new Set<AppActivityKind>()
  kinds.add(kind)
  waitingActivity.set(appId, kinds)
  if (activityTimer) return
  activityTimer = setTimeout(() => {
    activityTimer = null
    const waiting = [...waitingActivity]
    waitingActivity.clear()
    for (const [id, changed] of waiting) notify(activityListeners, { appId: id, kinds: [...changed] }, 'apps.activity')
  }, ACTIVITY_WAIT_MS)
  activityTimer.unref?.()
}
