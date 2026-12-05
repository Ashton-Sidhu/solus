import { clampDimension, type BrowserViewport, type BrowserViewportRequest } from '@solus/contracts/browser-types'
import type { NativeSurfaceRect } from './native-surface-coordinator.svelte'


export interface StageSize {
  width: number
  height: number
}

export interface StageFit {
  deviceWidth: number
  deviceHeight: number
  scale: number
  paintedWidth: number
  paintedHeight: number
}

export const STAGE_PADDING = 26

export function stageRoom(
  viewport: BrowserViewport,
  availableWidth: number,
  availableHeight: number,
): StageSize {
  const padding = viewport.mode === 'fill' ? 0 : STAGE_PADDING
  return {
    width: Math.max(0, availableWidth - padding * 2),
    height: Math.max(0, availableHeight - padding * 2),
  }
}

export function fitStage(
  viewport: BrowserViewport,
  availableWidth: number,
  availableHeight: number,
): StageFit {
  const { width, height } = stageRoom(viewport, availableWidth, availableHeight)
  if (width <= 0 || height <= 0) {
    return { deviceWidth: viewport.width, deviceHeight: viewport.height, scale: 0, paintedWidth: 0, paintedHeight: 0 }
  }
  const scale = Math.min(1, width / viewport.width, height / viewport.height)
  return {
    deviceWidth: viewport.width,
    deviceHeight: viewport.height,
    scale,
    paintedWidth: Math.round(viewport.width * scale),
    paintedHeight: Math.round(viewport.height * scale),
  }
}

export function fillSize(
  availableWidth: number,
  availableHeight: number,
): StageSize {
  return { width: clampDimension(availableWidth), height: clampDimension(availableHeight) }
}

export class FillViewport {
  private last: (StageSize & { pageKey: string }) | null = null

  update(pageKey: string, active: boolean, viewport: BrowserViewport, width: number, height: number): BrowserViewportRequest | null {
    if (!active || width < 1 || height < 1) {
      this.last = null
      return null
    }
    const size = fillSize(width, height)
    const previous = this.last
    this.last = { pageKey, ...size }
    if (previous?.pageKey === pageKey && previous.width === size.width && previous.height === size.height) return null
    if (viewport.mode !== 'fill' || (viewport.width === size.width && viewport.height === size.height)) return null
    return { mode: 'fill', ...size }
  }
}

export type StageResizeEdge = 'east' | 'south' | 'southeast'

export function resizeViewport(
  start: StageSize,
  delta: { x: number; y: number },
  scale: number,
  edge: StageResizeEdge,
): StageSize {
  if (!(scale > 0)) return { width: start.width, height: start.height }
  const growsWidth = edge === 'east' || edge === 'southeast'
  const growsHeight = edge === 'south' || edge === 'southeast'
  return {
    width: clampDimension(start.width + (growsWidth ? (delta.x * 2) / scale : 0)),
    height: clampDimension(start.height + (growsHeight ? (delta.y * 2) / scale : 0)),
  }
}

export const PARKED_GUEST_OFFSET = -100_000

export interface GuestPlacement {
  left: number
  top: number
  width: number
  height: number
  scale: number
  onScreen: boolean
  layer: NativeSurfaceRect['layer']
}

export function placeGuest(viewport: BrowserViewport, slot: NativeSurfaceRect | undefined): GuestPlacement {
  if (!slot) {
    return {
      left: PARKED_GUEST_OFFSET,
      top: PARKED_GUEST_OFFSET,
      width: viewport.width,
      height: viewport.height,
      scale: 1,
      onScreen: false,
      layer: 'workspace',
    }
  }
  return {
    left: slot.left,
    top: slot.top,
    width: slot.width,
    height: slot.height,
    scale: slot.width / viewport.width,
    onScreen: true,
    layer: slot.layer,
  }
}
