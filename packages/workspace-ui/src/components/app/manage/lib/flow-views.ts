import { createContext } from 'svelte'
import type { AppSignalActionView } from '@solus/contracts/apps'


export interface RunFlowView {
  readonly now: number
  readonly selectedStep: string | null
  selectStep(name: string): void
}

export const [getRunFlowView, setRunFlowView] = createContext<RunFlowView>()

export interface SignalFlowView {
  readonly isStacked: boolean
  readonly isBusy: boolean
  readonly editingActionId: string | null
  summaryOf(action: AppSignalActionView): string
  edit(action: AppSignalActionView | null): void
  setEnabled(action: AppSignalActionView, enabled: boolean): void
}

export const [getSignalFlowView, setSignalFlowView] = createContext<SignalFlowView>()
