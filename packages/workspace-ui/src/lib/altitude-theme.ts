import { ALTITUDE_THEMES } from '@solus/contracts/altitude-themes'
import type { ColorThemeId } from '@solus/contracts/settings'

export function altitudeGradient(stops: readonly string[]): string {
  return `linear-gradient(180deg, ${stops.join(', ')})`
}

export function applyAltitudeTheme(root: HTMLElement, id: ColorThemeId, isDark: boolean): void {
  const theme = ALTITUDE_THEMES.find((entry) => entry.id === id)
  root.toggleAttribute('data-altitude', !!theme)
  const colors = theme?.[isDark ? 'dark' : 'light']
  root.style.setProperty('--altitude-accent', colors?.accent ?? null)
  root.style.setProperty('--altitude-info', colors?.info ?? null)
  root.style.setProperty('--altitude-sky', theme ? altitudeGradient(theme.stops) : null)
  root.style.setProperty('--altitude-ink', theme?.ink ?? null)
}
