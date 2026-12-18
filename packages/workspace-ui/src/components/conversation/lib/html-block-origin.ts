import { getContext, setContext } from 'svelte'
import type { TaskLinkContext } from '../../tasks/link-control/lib/task-link-control'

export interface HtmlBlockOrigin {
  tabId: string
  linkContext: TaskLinkContext
  sideRoom: number
  onFocusedFrameResized: () => void
}

export const WIDE_RENDER_EDGE_PX = 104
const MIN_WIDE_ROOM_PX = 32

export function wideRenderRoom(transcriptWidth: number, readingColumnWidth: number): number {
  const room = Math.floor((transcriptWidth - readingColumnWidth) / 2 - WIDE_RENDER_EDGE_PX)
  return room >= MIN_WIDE_ROOM_PX ? room : 0
}

const HTML_BLOCK_ORIGIN = Symbol('html-block-origin')

export function setHtmlBlockOrigin(origin: () => HtmlBlockOrigin): void {
  setContext(HTML_BLOCK_ORIGIN, origin)
}

export function getHtmlBlockOrigin(): (() => HtmlBlockOrigin) | undefined {
  return getContext<(() => HtmlBlockOrigin) | undefined>(HTML_BLOCK_ORIGIN)
}
