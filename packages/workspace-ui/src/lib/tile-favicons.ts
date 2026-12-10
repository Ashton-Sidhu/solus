import { projectIconCells, type ProjectIconCell } from '@solus/client-core/project-icon'
import { hostKey } from '@solus/client-core/host-key'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { IpcContext, Place } from '@solus/contracts/types'
import { projectFaviconResolver } from './project-favicon'

const FOLDERS_READ = 8
const SAMPLE_SIZE = 16
const OPAQUE_ALPHA = 230
const SEEN_ALPHA = 100
const DARK_MARK_LUMINANCE = 70
const LIGHT_MARK_LUMINANCE = 225
const MARK_SHARE = 0.7
const SAME_IMAGE_DIFFERENCE = 6
const HUE_GROUPS = 12
const GRAY_WEIGHT = 0.02

export interface TileFolder {
  name: string
  places: readonly Place[]
  container: boolean
}

export type TileFaviconFit = 'fills' | 'clear' | 'dark' | 'light'

export interface TileFavicon {
  url: string
  fit: TileFaviconFit
  color: string | null
  pixels: Uint8ClampedArray | null
}

const images = new Map<string, Promise<TileFavicon>>()
const repositoriesByContainer = new Map<string, Promise<Place[]>>()

export function faviconFitOf(pixels: Uint8ClampedArray, size: number): TileFaviconFit {
  const alphaAt = (x: number, y: number) => pixels[(y * size + x) * 4 + 3] ?? 0
  let isFilled = true
  for (let step = Math.round(size * 0.3); step < Math.round(size * 0.7); step++) {
    const edges = [alphaAt(step, 0), alphaAt(step, size - 1), alphaAt(0, step), alphaAt(size - 1, step)]
    if (edges.some((alpha) => alpha < OPAQUE_ALPHA)) isFilled = false
  }
  if (isFilled) return 'fills'
  let seen = 0
  let dark = 0
  let light = 0
  for (let index = 0; index < pixels.length; index += 4) {
    if ((pixels[index + 3] ?? 0) < SEEN_ALPHA) continue
    const luminance = 0.2126 * (pixels[index] ?? 0) + 0.7152 * (pixels[index + 1] ?? 0) + 0.0722 * (pixels[index + 2] ?? 0)
    seen++
    if (luminance <= DARK_MARK_LUMINANCE) dark++
    if (luminance >= LIGHT_MARK_LUMINANCE) light++
  }
  if (seen > 0 && dark / seen >= MARK_SHARE) return 'dark'
  return seen > 0 && light / seen >= MARK_SHARE ? 'light' : 'clear'
}

function hueOf(red: number, green: number, blue: number, chroma: number): number {
  const max = Math.max(red, green, blue)
  if (max === red) return ((green - blue) / chroma + 6) % 6
  return max === green ? (blue - red) / chroma + 2 : (red - green) / chroma + 4
}

export function faviconColorOf(pixels: Uint8ClampedArray): string | null {
  const groups = Array.from({ length: HUE_GROUPS + 1 }, () => ({ weight: 0, red: 0, green: 0, blue: 0 }))
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3] ?? 0
    if (alpha < SEEN_ALPHA) continue
    const red = pixels[index] ?? 0
    const green = pixels[index + 1] ?? 0
    const blue = pixels[index + 2] ?? 0
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue)
    const isGray = chroma < 24
    const group = groups[isGray ? HUE_GROUPS : Math.round((hueOf(red, green, blue, chroma) / 6) * HUE_GROUPS) % HUE_GROUPS]
    if (!group) continue
    const weight = (alpha / 255) * (isGray ? GRAY_WEIGHT : chroma / 255)
    group.weight += weight
    group.red += red * weight
    group.green += green * weight
    group.blue += blue * weight
  }
  const main = groups.reduce((held, group) => (group.weight > held.weight ? group : held))
  if (main.weight === 0) return null
  return `rgb(${[main.red, main.green, main.blue].map((sum) => Math.round(sum / main.weight)).join(' ')})`
}

export function isSameImage(a: Pick<TileFavicon, 'url' | 'pixels'>, b: Pick<TileFavicon, 'url' | 'pixels'>): boolean {
  if (!a.pixels || !b.pixels) return a.url === b.url
  let difference = 0
  for (let index = 0; index < a.pixels.length; index++) difference += Math.abs((a.pixels[index] ?? 0) - (b.pixels[index] ?? 0))
  return difference / a.pixels.length < SAME_IMAGE_DIFFERENCE
}

async function readImage(url: string): Promise<TileFavicon> {
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.src = url
  await image.decode()
  const width = image.naturalWidth || SAMPLE_SIZE
  const height = image.naturalHeight || SAMPLE_SIZE
  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE_SIZE
  canvas.height = SAMPLE_SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return { url, fit: 'clear', color: null, pixels: null }
  const scale = SAMPLE_SIZE / Math.max(width, height)
  context.drawImage(image, (SAMPLE_SIZE - width * scale) / 2, (SAMPLE_SIZE - height * scale) / 2, width * scale, height * scale)
  const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data
  return { url, fit: faviconFitOf(pixels, SAMPLE_SIZE), color: faviconColorOf(pixels), pixels }
}

function imageOf(url: string): Promise<TileFavicon> {
  const held = images.get(url)
  if (held) return held
  const read = readImage(url).catch((): TileFavicon => ({ url, fit: 'clear', color: null, pixels: null }))
  images.set(url, read)
  return read
}

function repositoriesIn(container: Place): Promise<Place[]> {
  const key = hostKey(container.serverId, container.path)
  const held = repositoriesByContainer.get(key)
  if (held) return held
  const read = serverConnections.apiFor(container.serverId).projectScanFolder(container.path).then((scan) =>
    scan.members
      .filter((member) => member.discovered && member.state === 'git')
      .map((member) => ({ serverId: container.serverId, path: member.path })),
  )
  repositoriesByContainer.set(key, read)
  read.catch(() => repositoriesByContainer.delete(key))
  return read
}

async function faviconAt(places: readonly Place[], ctxFor: (path: string) => IpcContext): Promise<string | null> {
  for (const place of places) {
    const url = await projectFaviconResolver.resolve({
      serverId: place.serverId,
      projectRoot: place.path,
      origin: serverConnections.httpOriginFor(place.serverId),
      api: serverConnections.apiFor(place.serverId),
      ctx: ctxFor(place.path),
    }).catch(() => null)
    if (url) return url
  }
  return null
}

async function foldersIn(folder: TileFolder): Promise<TileFolder[]> {
  const [first] = folder.places
  if (!folder.container) return [folder]
  if (!first) return []
  const repositories = await repositoriesIn(first).catch(() => [])
  return repositories.map((repository) => ({ name: hostPathBaseName(repository.path), places: [repository], container: false }))
}

export async function tileCells(
  folders: readonly TileFolder[],
  ctxFor: (path: string) => IpcContext,
): Promise<ProjectIconCell<TileFavicon>[]> {
  const read = (await Promise.all(folders.map(foldersIn))).flat().slice(0, FOLDERS_READ)
  const cells = await Promise.all(read.map(async ({ name, places }) => {
    const url = await faviconAt(places, ctxFor)
    return { name, favicon: url ? await imageOf(url) : null }
  }))
  return projectIconCells(cells, isSameImage)
}
