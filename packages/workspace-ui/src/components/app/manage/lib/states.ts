import type { AppCallOutcome, AppRunState, AppRuntimeView, AppSignalDelivery, AppStepState, AppSummary, AppVersionState } from '@solus/contracts/apps'
import { appRunState } from './overview'

export type ManageState = 'ok' | 'failed' | 'running' | 'starting' | 'sleeping' | 'paused' | 'stopped' | 'idle' | 'warning' | 'offline'

export function callState(outcome: AppCallOutcome): ManageState {
  return outcome
}

const RUN_STATES = {
  running: 'running',
  sleeping: 'sleeping',
  succeeded: 'ok',
  failed: 'failed',
  terminated: 'stopped',
} satisfies { [State in AppRunState]: ManageState }

export function runState(state: AppRunState): ManageState {
  return RUN_STATES[state]
}

const STEP_STATES = {
  running: 'running',
  done: 'ok',
  failed: 'failed',
  sleeping: 'sleeping',
} satisfies { [State in AppStepState]: ManageState }

export function stepState(state: AppStepState): ManageState {
  return STEP_STATES[state]
}

const VERSION_STATES = {
  building: 'starting',
  active: 'ok',
  superseded: 'idle',
  failed: 'failed',
} satisfies { [State in AppVersionState]: ManageState }

export function versionState(state: AppVersionState): ManageState {
  return VERSION_STATES[state]
}

const DELIVERY_STATES = {
  delivered: 'ok',
  failed: 'failed',
  throttled: 'warning',
} satisfies { [Status in AppSignalDelivery['status']]: ManageState }

export function deliveryState(status: AppSignalDelivery['status']): ManageState {
  return DELIVERY_STATES[status]
}

export function appState(
  app: Pick<AppSummary, 'stopped' | 'activeVersion' | 'buildingVersion'>,
  runtime: Pick<AppRuntimeView, 'running'> | null,
  isHostUnreachable: boolean,
): ManageState {
  if (isHostUnreachable) return 'offline'
  const state = appRunState(app)
  if (state === 'building') return 'starting'
  if (state === 'running' && runtime?.running) return 'running'
  return 'idle'
}
