import { DOT_GAP_PX, DOT_GRID_SIZE, DOT_SIZE_PX, type DotKeyframe, type DotMarkName } from '@solus/client-core/dot-marks'

export function dotAnimationKeyframes(keyframes: readonly DotKeyframe[]): Keyframe[] {
  return keyframes.map(({ offset, scale, easing }) => {
    const keyframe: Keyframe = { offset, transform: `scale(${scale})` }
    if (easing) keyframe.easing = easing
    return keyframe
  })
}

export function msUntilCycleEnd(timelineMs: number, durationMs: number): number {
  return durationMs - (timelineMs % durationMs)
}

export type DotMarkSwitch =
  | { kind: 'keep' }
  | { kind: 'now' }
  | { kind: 'atCycleEnd'; delayMs: number }

export function planDotMarkSwitch(input: {
  shown: DotMarkName | null
  requested: DotMarkName | null
  shownDurationMs: number
  timelineMs: number
  reducedMotion: boolean
}): DotMarkSwitch {
  if (input.requested === input.shown) return { kind: 'keep' }
  if (!input.shown || !input.requested || input.reducedMotion) return { kind: 'now' }
  return { kind: 'atCycleEnd', delayMs: msUntilCycleEnd(input.timelineMs, input.shownDurationMs) }
}

export const DOT_MATRIX_BOX_PX = DOT_GRID_SIZE * DOT_SIZE_PX + (DOT_GRID_SIZE - 1) * DOT_GAP_PX

export function dotCellOffset(index: number, boxPx: number): number {
  return index * ((DOT_SIZE_PX + DOT_GAP_PX) * boxPx) / DOT_MATRIX_BOX_PX
}

export function dotSizePx(boxPx: number): number {
  return (DOT_SIZE_PX * boxPx) / DOT_MATRIX_BOX_PX
}
