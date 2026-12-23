import { themeTexture } from '@solus/client-core/theme-textures'
import { GRADIENT_THEMES } from '@solus/contracts/gradient-themes'
import type { ColorThemeId } from '@solus/contracts/settings'

export function textureImage(id: ColorThemeId) {
  const tile = themeTexture(id)
  if (!tile) return undefined
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${tile.width}" height="${tile.height}"><path d="${tile.path}" transform="translate(0 0.8)" fill-opacity=".16"/><path d="${tile.path}" fill="white" fill-opacity=".32"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

export function themeGradient(stops: readonly string[]): string {
  return `linear-gradient(180deg, ${stops.join(', ')})`
}

export function applyGradientTheme(root: HTMLElement, id: ColorThemeId, isDark: boolean) {
  function set(name: string, value: string | undefined) {
    root.style.setProperty(`--solus-gradient-${name}`, value ?? null)
  }

  const theme = GRADIENT_THEMES.find((entry) => entry.id === id)
  root.toggleAttribute('data-gradient-theme', !!theme)
  const colors = theme?.[isDark ? 'dark' : 'light']
  const details = colors && 'surface' in colors ? colors : undefined
  set('surface', details?.surface)
  set('border', details?.border)
  set('secondary-text', details?.secondaryText)
  set('placeholder', colors && 'placeholder' in colors ? colors.placeholder : undefined)
  set('canvas', colors?.canvas)
  set('sidebar', colors?.sidebar)
  set('accent', colors?.accent)
  set('info', colors?.info)
  set('day', theme?.light.sidebar)
  set('night', theme?.dark.sidebar)
  set('texture', textureImage(id))
  set('sky', theme ? themeGradient(theme.stops) : undefined)
  set('ink', theme?.ink)
  return colors
}
