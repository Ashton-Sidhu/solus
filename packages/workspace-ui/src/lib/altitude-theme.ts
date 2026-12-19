import { ALTITUDE_THEMES } from '@solus/contracts/altitude-themes'
import type { ColorThemeId } from '@solus/contracts/settings'

export function altitudeGradient(stops: readonly string[]): string {
  return `linear-gradient(180deg, ${stops.join(', ')})`
}

export function altitudeSurfaces(theme: (typeof ALTITUDE_THEMES)[number], isDark: boolean) {
  const tint = isDark ? theme.stops[0] : theme.light.accent
  const base = isDark ? '#13151d' : '#ffffff'
  return {
    canvas: `color-mix(in srgb, ${tint} ${isDark ? 14 : 5}%, ${base})`,
    sidebar: `color-mix(in srgb, ${tint} ${isDark ? 23 : 11}%, ${base})`,
  }
}

export function applyAltitudeTheme(root: HTMLElement, id: ColorThemeId, isDark: boolean): void {
  const theme = ALTITUDE_THEMES.find((entry) => entry.id === id)
  root.toggleAttribute('data-altitude', !!theme)
  const colors = theme?.[isDark ? 'dark' : 'light']
  const surfaces = theme && altitudeSurfaces(theme, isDark)
  root.style.setProperty('--altitude-canvas', surfaces?.canvas ?? null)
  root.style.setProperty('--altitude-sidebar', surfaces?.sidebar ?? null)
  root.style.setProperty('--altitude-accent', colors?.accent ?? null)
  root.style.setProperty('--altitude-info', colors?.info ?? null)
  root.style.setProperty('--altitude-sky', theme ? altitudeGradient(theme.stops) : null)
  root.style.setProperty('--altitude-ink', theme?.ink ?? null)
}
