
export interface Size { w: number; h: number }
export interface ScenePoint { x: number; y: number }
export interface SceneRect { x: number; y: number; w: number; h: number }

export interface FleetView {
  scale: number
  x: number
  y: number
}

export const VIEW_SCALE = {
  min: 0.35,
  max: 2.5,
  legible: 0.6,
}

export const FRAME_HEIGHT = { min: 576, max: 880 }

export const IDENTITY_VIEW: FleetView = { scale: 1, x: 0, y: 0 }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function frameHeight(sceneHeight: number): number {
  return Math.round(clamp(sceneHeight, FRAME_HEIGHT.min, FRAME_HEIGHT.max))
}

export function fitView(scene: Size, frame: Size): FleetView {
  if (scene.w <= 0 || scene.h <= 0 || frame.w <= 0 || frame.h <= 0) return IDENTITY_VIEW
  const fits = Math.min(1, frame.w / scene.w, frame.h / scene.h)
  const scale = Math.max(VIEW_SCALE.legible, fits)
  const x = (frame.w - scene.w * scale) / 2
  const y = scene.h * scale <= frame.h ? (frame.h - scene.h * scale) / 2 : 0
  return { scale, x, y }
}

export function zoomView(view: FleetView, factor: number, anchor: ScenePoint): FleetView {
  const scale = clamp(view.scale * factor, VIEW_SCALE.min, VIEW_SCALE.max)
  const ratio = scale / view.scale
  return { scale, x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio }
}

export function panView(view: FleetView, dx: number, dy: number): FleetView {
  return { ...view, x: view.x + dx, y: view.y + dy }
}

export function toFrame(view: FleetView, point: ScenePoint): ScenePoint {
  return { x: view.x + point.x * view.scale, y: view.y + point.y * view.scale }
}

export function toScene(view: FleetView, point: ScenePoint): ScenePoint {
  return { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale }
}

export function centerOn(view: FleetView, point: ScenePoint, frame: Size): FleetView {
  const scale = Math.max(view.scale, VIEW_SCALE.legible)
  return { scale, x: frame.w / 2 - point.x * scale, y: frame.h / 2 - point.y * scale }
}

export function revealRect(view: FleetView, rect: SceneRect, frame: Size, margin = 16): FleetView {
  const left = view.x + rect.x * view.scale
  const top = view.y + rect.y * view.scale
  const right = left + rect.w * view.scale
  const bottom = top + rect.h * view.scale
  const dx = left < margin ? margin - left : right > frame.w - margin ? frame.w - margin - right : 0
  const dy = top < margin ? margin - top : bottom > frame.h - margin ? frame.h - margin - bottom : 0
  return dx === 0 && dy === 0 ? view : panView(view, dx, dy)
}

export function anchorView(view: FleetView, before: ScenePoint, after: ScenePoint): FleetView {
  return panView(view, (before.x - after.x) * view.scale, (before.y - after.y) * view.scale)
}
