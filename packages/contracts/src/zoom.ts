export const ZOOM_FACTOR_MIN = 0.5
export const ZOOM_FACTOR_MAX = 2
export const ZOOM_FACTOR_DEFAULT = 1
export const ZOOM_FACTOR_STEP = 0.1

export function clampZoomFactor(factor: number): number {
  if (!Number.isFinite(factor)) return ZOOM_FACTOR_DEFAULT
  return Math.min(ZOOM_FACTOR_MAX, Math.max(ZOOM_FACTOR_MIN, factor))
}

export function stepZoomFactor(current: number, direction: 1 | -1): number {
  const stepped = Math.round((clampZoomFactor(current) + direction * ZOOM_FACTOR_STEP) * 10) / 10
  return clampZoomFactor(stepped)
}
