import { tick } from 'svelte'

interface ImageGesture extends Event {
  scale?: number
  clientX?: number
  clientY?: number
}

export function imagePinch(image: HTMLImageElement, zoom: (factor: number, x?: number, y?: number) => void) {
  const controller = new AbortController()
  const options = { passive: false, signal: controller.signal }
  let previousScale = 1

  image.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? image.clientHeight : 1
    zoom(Math.exp(-event.deltaY * unit / 100), event.clientX, event.clientY)
  }, options)

  function gesture(event: ImageGesture) {
    event.preventDefault()
    event.stopPropagation()
    if (event.type !== 'gesturechange') {
      previousScale = 1
      return
    }
    const scale = event.scale
    if (!scale || !Number.isFinite(scale) || scale < 0) return
    zoom(scale / previousScale, event.clientX, event.clientY)
    previousScale = scale
  }

  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) image.addEventListener(name, gesture, options)
  return { destroy: () => controller.abort() }
}

export async function resizeImage(
  image: HTMLImageElement,
  viewport: HTMLElement,
  setWidth: (width: number | null) => void,
  factor: number | null,
  x?: number,
  y?: number,
) {
  const before = image.getBoundingClientRect()
  if (!before.width || !before.height || !image.naturalWidth) return
  const frame = viewport.getBoundingClientRect()
  const clientX = x ?? frame.left + frame.width / 2
  const clientY = y ?? frame.top + frame.height / 2
  const padding = parseFloat(getComputedStyle(viewport).paddingLeft) * 2
  const fit = Math.min(image.naturalWidth, frame.width - padding, (frame.height - padding) * before.width / before.height)
  const width = factor === null ? image.naturalWidth : Math.min(before.width * factor, image.naturalWidth * 6)
  setWidth(width <= fit ? null : width)
  await tick()
  const after = image.getBoundingClientRect()
  viewport.scrollLeft += after.left + (clientX - before.left) * after.width / before.width - clientX
  viewport.scrollTop += after.top + (clientY - before.top) * after.height / before.height - clientY
}
