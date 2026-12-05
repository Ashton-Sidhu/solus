import type { ToolProgress } from './types'

export interface ToolProgressView {
  message: string | null
  fraction: number | null
  percent: number | null
}

export function toolProgressView(progress: ToolProgress | undefined): ToolProgressView | null {
  if (!progress) return null
  const message = progress.message?.trim() || null
  const total = progress.total
  const fraction = total !== undefined && Number.isFinite(total) && total > 0 && Number.isFinite(progress.progress)
    ? Math.min(1, Math.max(0, progress.progress / total))
    : null
  return { message, fraction, percent: fraction === null ? null : Math.floor(fraction * 100) }
}
