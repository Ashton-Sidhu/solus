import type { CommentPin, PlanComment } from '@solus/contracts/types'
import { isAgentMessage, isResolved } from '../../comments/lib/thread'
import {
  placeThreadCard,
  THREAD_CARD_WIDTH,
  type ThreadCardAnchor,
  type ThreadCardPlacement,
} from './thread-card-position'


export const PIN_SIZE = 22

export interface Box {
  width: number
  height: number
}

export interface Rect extends Box {
  left: number
  top: number
}

export function pinFromPointer(clientX: number, clientY: number, rect: Rect): CommentPin {
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  return {
    x: rect.width > 0 ? clamp((clientX - rect.left) / rect.width) : 0,
    y: rect.height > 0 ? clamp((clientY - rect.top) / rect.height) : 0,
  }
}

export function pinnedThreads(comments: readonly PlanComment[]): PlanComment[] {
  return comments.filter((c) => c.pin !== undefined)
}

export function nextPinLabel(comments: readonly PlanComment[]): string {
  return `Pin ${pinnedThreads(comments).length + 1}`
}

export type PinTone = 'open' | 'agent' | 'resolved'

export function pinTone(comment: PlanComment): PinTone {
  if (isResolved(comment)) return 'resolved'
  return isAgentMessage(comment) ? 'agent' : 'open'
}

export interface PlacedPin {
  comment: PlanComment
  number: number
  left: number
  top: number
  tone: PinTone
}

export function placePins(comments: readonly PlanComment[], box: Box, showResolved: boolean): PlacedPin[] {
  const placed: PlacedPin[] = []
  pinnedThreads(comments).forEach((comment, index) => {
    const tone = pinTone(comment)
    if (tone === 'resolved' && !showResolved) return
    placed.push({
      comment,
      number: index + 1,
      left: comment.pin!.x * box.width,
      top: comment.pin!.y * box.height,
      tone,
    })
  })
  return placed
}

export function cardWidthFor(pane: Box, inset = 16): number {
  return Math.max(200, Math.min(THREAD_CARD_WIDTH, pane.width - inset * 2))
}

export function pinAnchor(pin: CommentPin, box: Box): ThreadCardAnchor {
  return { x: pin.x * box.width + PIN_SIZE / 2, y: pin.y * box.height - PIN_SIZE / 2 }
}

export function wholeRenderAnchor(pane: Box, cardWidth: number, inset = 16, gap = 14): ThreadCardAnchor {
  return { x: pane.width - inset - cardWidth - gap, y: inset }
}

export function placeCommentCard(comment: Pick<PlanComment, 'pin'>, cardHeight: number, pane: Box): ThreadCardPlacement {
  const width = cardWidthFor(pane)
  const anchor = comment.pin ? pinAnchor(comment.pin, pane) : wholeRenderAnchor(pane, width)
  return placeThreadCard({ anchor, card: { width, height: cardHeight }, pane, inspectorFootprint: 0 })
}
