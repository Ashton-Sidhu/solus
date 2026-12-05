import { getContext, setContext } from 'svelte'

export interface WorkPaneContext {
  contentVersion: () => Promise<number>
  isDirty: () => boolean
  canEdit: () => boolean
  restoreRevision: (revisionId: number) => Promise<void>
}

const KEY = Symbol('work-pane')

export function setWorkPaneContext(context: WorkPaneContext): void {
  setContext(KEY, context)
}

export function getWorkPaneContext(): WorkPaneContext | null {
  return getContext<WorkPaneContext | undefined>(KEY) ?? null
}
