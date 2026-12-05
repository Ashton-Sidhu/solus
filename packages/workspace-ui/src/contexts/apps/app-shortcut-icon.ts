import { svgImageUrl } from './app-icons.store.svelte'

const ICON_PIXELS = 1024

export interface AppShortcutIconSource {
  monogram: string
  hue: number
  svg: string | null
}

export async function appShortcutIconPng(source: AppShortcutIconSource): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(ICON_PIXELS, ICON_PIXELS)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This client cannot draw the icon of the shortcut.')
  if (!(source.svg && await drawSvg(context, source.svg))) drawMonogram(context, source.monogram, source.hue)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return blob.arrayBuffer()
}

async function drawSvg(context: OffscreenCanvasRenderingContext2D, svg: string): Promise<boolean> {
  const image = new Image()
  image.src = svgImageUrl(svg)
  try {
    await image.decode()
  } catch {
    return false
  }
  const box = viewBoxOf(svg)
  const width = box?.width || image.naturalWidth || ICON_PIXELS
  const height = box?.height || image.naturalHeight || ICON_PIXELS
  const scale = ICON_PIXELS / Math.max(width, height)
  context.drawImage(image, (ICON_PIXELS - width * scale) / 2, (ICON_PIXELS - height * scale) / 2, width * scale, height * scale)
  return true
}

function viewBoxOf(svg: string): { width: number; height: number } | null {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  if (!(root instanceof SVGSVGElement)) return null
  const { width, height } = root.viewBox.baseVal
  return width > 0 && height > 0 ? { width, height } : null
}

function drawMonogram(context: OffscreenCanvasRenderingContext2D, monogram: string, hue: number): void {
  const inset = ICON_PIXELS * 0.1
  const side = ICON_PIXELS - inset * 2
  context.fillStyle = `oklch(0.9 0.06 ${hue})`
  context.beginPath()
  context.roundRect(inset, inset, side, side, side * 0.225)
  context.fill()
  context.fillStyle = `oklch(0.42 0.1 ${hue})`
  context.font = `600 ${Math.round(side * 0.5)}px ${getComputedStyle(document.body).fontFamily}`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(monogram, ICON_PIXELS / 2, ICON_PIXELS / 2 + side * 0.03)
}
