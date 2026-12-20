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
  const theme = GRADIENT_THEMES.find((entry) => entry.id === id)
  root.toggleAttribute('data-gradient-theme', !!theme)
  const colors = theme?.[isDark ? 'dark' : 'light']
  root.style.setProperty('--solus-gradient-canvas', colors?.canvas ?? null)
  root.style.setProperty('--solus-gradient-sidebar', colors?.sidebar ?? null)
  root.style.setProperty('--solus-gradient-accent', colors?.accent ?? null)
  root.style.setProperty('--solus-gradient-info', colors?.info ?? null)
  root.style.setProperty('--solus-gradient-day', theme?.light.sidebar ?? null)
  root.style.setProperty('--solus-gradient-night', theme?.dark.sidebar ?? null)
  root.style.setProperty('--solus-gradient-texture', textureImage(id) ?? null)
  root.style.setProperty('--solus-gradient-sky', theme ? themeGradient(theme.stops) : null)
  root.style.setProperty('--solus-gradient-ink', theme?.ink ?? null)
  return colors
}
