import type { DeferredWork } from '@solus/contracts/session-history'
import type { QuestionAnswer, ToolProgress, ToolResultAudio, ToolResultImage } from '@solus/contracts/types'
import type { SecretOutcomeRecord } from '@solus/contracts/secret-request'
import type { TranscriptModel } from './transcript-model'

export interface ToolItem {
  kind: 'tool'
  id: string
  deferredWork?: DeferredWork
  toolInputKey?: string
  viewedImagePath?: string
  timestamp?: number
  toolId: string
  toolName: string
  input: string | null
  status: 'running' | 'completed' | 'error'
  errorHead: string | null
  childCount: number
  subagent: string | null
  providerTaskId?: string
  report: string | null
  completedAt?: number
  images?: readonly ToolResultImage[]
  lastToolName?: string
  progress?: ToolProgress
  audio?: readonly ToolResultAudio[]
  leftOut?: readonly string[]
  questionAnswer?: QuestionAnswer
  questionResult?: string
  secretOutcomes?: SecretOutcomeRecord[]
  children?: TranscriptModel
}

export class ToolRowIndex {
  private readonly toolRows = new Map<string, string | null>()

  add(toolId: string, rowId: string): void {
    const prior = this.toolRows.get(toolId)
    this.toolRows.set(toolId, prior === undefined || prior === rowId ? rowId : null)
  }

  find(model: Pick<TranscriptModel, 'order' | 'items'>, toolId: string, runningOnly = false): string | undefined {
    const rowId = this.toolRows.get(toolId)
    if (rowId === undefined) return undefined
    if (rowId !== null) {
      const item = model.items.get(rowId)
      return item?.kind === 'tool' && item.toolId === toolId && (!runningOnly || item.status === 'running') ? rowId : undefined
    }
    for (let index = model.order.length - 1; index >= 0; index -= 1) {
      const id = model.order[index]
      const item = id ? model.items.get(id) : undefined
      if (item?.kind === 'tool' && item.toolId === toolId && (!runningOnly || item.status === 'running')) return id
    }
    for (const [id, item] of model.items) {
      if (item.kind === 'tool' && item.toolId === toolId && (!runningOnly || item.status === 'running')) return id
    }
    return undefined
  }
}
