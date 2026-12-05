import type { ChangedFileStat } from '@solus/contracts/types'
import { dirName } from './activity-data'


export const RAIL_FOLD_MAX = 1000

export function isRailFolded(contentWidth: number): boolean {
  return contentWidth > 0 && contentWidth <= RAIL_FOLD_MAX
}

export const FILE_ROW_HEIGHT = { nested: 44, root: 30 } as const

export const CHECKS_VISIBLE_ROWS = 6
export const FILES_VISIBLE_ROWS = 7

export function fileRowHeight(file: ChangedFileStat): number {
  return dirName(file.path) ? FILE_ROW_HEIGHT.nested : FILE_ROW_HEIGHT.root
}

export function listViewportHeight(rowHeights: number[], maxRows: number): number {
  const total = rowHeights.reduce((sum, height) => sum + height, 0)
  if (rowHeights.length <= maxRows) return total
  const shown = rowHeights.slice(0, maxRows).reduce((sum, height) => sum + height, 0)
  return shown + Math.round(rowHeights[maxRows] / 2)
}
