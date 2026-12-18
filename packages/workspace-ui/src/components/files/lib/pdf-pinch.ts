import type { PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'

export const MIN_SCALE = 0.25
export const MAX_SCALE = 5
const DRAWING_DELAY = 120

interface PdfGestureEvent extends Event {
  scale?: number
  clientX?: number
  clientY?: number
}

interface PageAnchor {
  page: Element
  x: number
  y: number
  clientX: number
  clientY: number
}

function pageAnchor(view: PDFViewer, event: Event, clientX: number, clientY: number): PageAnchor | null {
  const page = (event.target instanceof Element && event.target.closest('.page')) ||
    view.container.querySelector(`[data-page-number="${view.currentPageNumber}"]`)
  if (!page) return null
  const rect = page.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return { page, clientX, clientY, x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height }
}

export function bindPdfPinch(view: PDFViewer) {
  const { container } = view
  const controller = new AbortController()
  const options = { passive: false, signal: controller.signal }
  let anchor: PageAnchor | null = null
  let scale = 0
  let frame = 0
  let lastWheel = -Infinity
  let redrawAt = 0
  let gestureScale = 1

  function reset(finish = false) {
    if (frame) {
      cancelAnimationFrame(frame)
      if (finish) applyScale()
    }
    frame = 0
    anchor = null
    scale = 0
    gestureScale = 1
  }

  function applyScale() {
    frame = 0
    if (!anchor || Math.round(scale * 100) / 100 === view.currentScale) return
    view.updateScale({ scaleFactor: scale / view.currentScale, drawingDelay: DRAWING_DELAY })
    redrawAt = performance.now() + DRAWING_DELAY
    const rect = anchor.page.getBoundingClientRect()
    container.scrollBy({
      left: rect.left + rect.width * anchor.x - anchor.clientX,
      top: rect.top + rect.height * anchor.y - anchor.clientY,
      behavior: 'instant',
    })
    view.update()
  }

  function zoom(event: PdfGestureEvent, factor: number) {
    const { clientX, clientY } = event
    if (clientX == null || clientY == null || !Number.isFinite(factor)) return
    if (!anchor || clientX !== anchor.clientX || clientY !== anchor.clientY) {
      anchor = pageAnchor(view, event, clientX, clientY)
    }
    if (!anchor) return
    event.preventDefault()
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, (scale || view.currentScale) * factor))
    if (!frame) frame = requestAnimationFrame(applyScale)
  }

  container.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) {
      if (anchor) reset(true)
      return
    }
    if (event.timeStamp - lastWheel > 200) reset()
    lastWheel = event.timeStamp
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1
    zoom(event, Math.exp(-event.deltaY * unit / 100))
  }, options)

  function gesture(event: PdfGestureEvent) {
    event.preventDefault()
    if (event.type === 'gestureend') {
      reset(true)
      return
    }
    const next = event.scale ?? 1
    if (!Number.isFinite(next) || next <= 0) return
    if (event.type === 'gesturestart') reset()
    else zoom(event, next / gestureScale)
    gestureScale = next
  }

  container.addEventListener('gesturestart', gesture, options)
  container.addEventListener('gesturechange', gesture, options)
  container.addEventListener('gestureend', gesture, options)

  return {
    reset,
    destroy() {
      controller.abort()
      reset()
      if (performance.now() < redrawAt) view.refresh(true)
    },
  }
}
