import type { FilePreviewResult } from '@solus/contracts/types'

export type NonTextFile = Extract<FilePreviewResult, { ok: true; kind: 'media' | 'binary' }>

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (roundFileSize(value) >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const rounded = roundFileSize(value)
  return `${rounded < 10 ? rounded.toFixed(1) : rounded} ${units[unit]}`
}

function roundFileSize(value: number): number {
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value)
}
