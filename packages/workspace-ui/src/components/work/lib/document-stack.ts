
import type { WorkType } from '@solus/contracts/types'

export type DocumentStackEntry = {
  workId: string
  title: string
  workType?: WorkType
  contentVersion?: number
  updatedAt?: string
  streaming: boolean
}

export function stackKicker(types: Array<WorkType | undefined>): string {
  const distinct = new Set(types.map((type) => type ?? 'doc'))
  if (distinct.size > 1) return 'files'
  const [only] = distinct
  if (only === 'slides') return 'decks'
  if (only === 'artifact') return 'artifacts'
  return 'documents'
}

export function stackTitle(entries: DocumentStackEntry[]): string {
  return `${entries.length} ${stackKicker(entries.map((entry) => entry.workType))}`
}

export function stackLastEditedAt(entries: DocumentStackEntry[]): number {
  return entries.reduce((newest, entry) => {
    const at = entry.updatedAt ? Date.parse(entry.updatedAt) : NaN
    return Number.isNaN(at) ? newest : Math.max(newest, at)
  }, 0)
}
