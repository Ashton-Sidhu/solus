import type { ColorThemeAppearance, ColorThemeId, ThemeMode } from '@solus/contracts/settings'

export interface ThemePreviewColors {
  canvas: string
  sidebar: string
  surface: string
  accent: string
  info: string
  line: string
}

const LIGHT_PREVIEW: ThemePreviewColors = {
  canvas: '#fffffd',
  sidebar: '#f9f8f4',
  surface: '#ffffff',
  accent: '#d97757',
  info: '#3e63a8',
  line: 'rgb(42 38 24 / 0.18)',
}

const DARK_PREVIEW: ThemePreviewColors = {
  canvas: '#262522',
  sidebar: '#211f1c',
  surface: '#302f2b',
  accent: '#e68e6b',
  info: '#93aee8',
  line: 'rgb(240 237 229 / 0.16)',
}

export const THEME_MODE_TILES: ReadonlyArray<{
  mode: ThemeMode
  label: string
  ariaLabel: string
}> = [
  { mode: 'system', label: 'System', ariaLabel: 'Follow the system appearance' },
  { mode: 'light', label: 'Light', ariaLabel: 'Use light mode' },
  { mode: 'dark', label: 'Dark', ariaLabel: 'Use dark mode' },
]

export const COLOR_THEMES: ReadonlyArray<{
  id: ColorThemeId
  label: string
  light: ThemePreviewColors
  dark: ThemePreviewColors
}> = [
  { id: 'solus', label: 'Solus', light: LIGHT_PREVIEW, dark: DARK_PREVIEW },
  {
    id: 'kyoto',
    label: 'Kyoto',
    light: { ...LIGHT_PREVIEW, accent: '#d9622b', info: '#2b4f86' },
    dark: { ...DARK_PREVIEW, accent: '#ee8a4f', info: '#9db4d9' },
  },
]

export function colorThemePreview(id: ColorThemeId, appearance: ColorThemeAppearance): ThemePreviewColors {
  const theme = COLOR_THEMES.find((entry) => entry.id === id) ?? COLOR_THEMES[0]
  return theme[appearance]
}

export function themeSwatch(colors: ThemePreviewColors): string {
  return `conic-gradient(from 225deg, ${colors.accent} 0 120deg, ${colors.info} 120deg 200deg, ${colors.canvas} 200deg 360deg)`
}

export function colorThemeUse(id: ColorThemeId, chosen: Readonly<Record<ColorThemeAppearance, ColorThemeId>>): string {
  if (chosen.light === id && chosen.dark === id) return 'Light and dark'
  if (chosen.light === id) return 'Light'
  if (chosen.dark === id) return 'Dark'
  return 'Not in use'
}
