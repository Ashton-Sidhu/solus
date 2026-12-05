
export const MODAL_MIN_WIDTH = 320
export const MODAL_MIN_HEIGHT = 240

const VIEWPORT_MARGIN = 16

export type ModalSizeKey =
  | 'session-picker'
  | 'settings'
  | 'directory-picker'
  | 'project-search'

export type ModalAnchor = 'center' | 'top'

export type ModalEdge =
  | 'top'
  | 'right'
  | 'bottom'
  | 'left'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'

const EDGE_DIRECTION = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  'top-left': { x: -1, y: -1 },
  'top-right': { x: 1, y: -1 },
  'bottom-left': { x: -1, y: 1 },
  'bottom-right': { x: 1, y: 1 },
} as const satisfies Record<ModalEdge, { x: -1 | 0 | 1; y: -1 | 0 | 1 }>

export function hasTopHandles(anchor: ModalAnchor): boolean {
  return anchor === 'center'
}

export interface ModalSize {
  width: number
  height: number
}

export interface ModalBox {
  size: ModalSize
  max: ModalSize
}

export function measureModal(card: DOMRect, viewport: ModalSize, anchor: ModalAnchor): ModalBox {
  return {
    size: { width: card.width, height: card.height },
    max: maxModalSize(viewport, card.top, anchor),
  }
}

export function maxModalSize(
  viewport: ModalSize,
  top: number,
  anchor: ModalAnchor,
): ModalSize {
  return {
    width: viewport.width - VIEWPORT_MARGIN * 2,
    height: anchor === 'center' ? viewport.height - VIEWPORT_MARGIN * 2 : viewport.height - top - VIEWPORT_MARGIN,
  }
}

export function resizeModal(
  start: ModalSize,
  delta: { x: number; y: number },
  edge: ModalEdge,
  anchor: ModalAnchor,
  max: ModalSize,
): ModalSize {
  const direction = EDGE_DIRECTION[edge]
  return clampModalSize(
    {
      width: start.width + delta.x * direction.x * 2,
      height: start.height + delta.y * direction.y * (anchor === 'center' ? 2 : 1),
    },
    max,
  )
}

export function clampModalSize(size: ModalSize, max: ModalSize): ModalSize {
  return {
    width: Math.round(clamp(size.width, MODAL_MIN_WIDTH, max.width)),
    height: Math.round(clamp(size.height, MODAL_MIN_HEIGHT, max.height)),
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, max), Math.max(min, value))
}

export function modalSizeStyle(size: ModalSize | null): string | undefined {
  if (!size) return undefined
  return `width: min(${size.width}px, 100vw - ${VIEWPORT_MARGIN * 2}px); height: min(${size.height}px, 100dvh - ${VIEWPORT_MARGIN * 2}px); max-width: none; max-height: none;`
}

function storageKey(key: ModalSizeKey): string {
  return `solus.modal-size.${key}`
}

export function readSavedModalSize(
  key: ModalSizeKey,
  storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage,
): ModalSize | null {
  let raw: string | null | undefined
  try {
    raw = storage?.getItem(storageKey(key))
  } catch {
    return null
  }
  const [width, height] = (raw ?? '').split('x').map(Number)
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null
  if (width < MODAL_MIN_WIDTH || height < MODAL_MIN_HEIGHT) return null
  return { width, height }
}

export function saveModalSize(
  key: ModalSizeKey,
  size: ModalSize | null,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage,
): void {
  try {
    if (size) storage?.setItem(storageKey(key), `${size.width}x${size.height}`)
    else storage?.removeItem(storageKey(key))
  } catch {
  }
}
