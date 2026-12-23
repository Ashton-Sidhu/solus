import { GRADIENT_THEMES, gradientPreviewStops } from '@solus/contracts/gradient-themes'
import { textureImage } from '../../../lib/gradient-theme'
import type { ColorThemeAppearance, ColorThemeId, ThemeMode } from '@solus/contracts/settings'

export interface ThemePreviewColors {
  swatch?: string
  textured?: boolean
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
  accent: '#ae4829',
  info: '#3e63a8',
  line: 'rgb(42 38 24 / 0.18)',
}

const DARK_PREVIEW: ThemePreviewColors = {
  canvas: '#181715',
  sidebar: '#2d2b27',
  surface: '#36342f',
  accent: '#f6a181',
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

function gradientPreview(theme: (typeof GRADIENT_THEMES)[number], appearance: ColorThemeAppearance) {
  const light = appearance === 'light'
  const colors = theme[appearance]
  const [start, middle, glow, end] = gradientPreviewStops(theme, appearance)
  const texture = textureImage(theme.id)
  const gradient = `linear-gradient(145deg, ${start} 16%, ${middle} 40%, ${glow} 60%, ${end} 84%)`
  const swatch = texture ? `${texture}, ${gradient}` : gradient
  return { ...(light ? LIGHT_PREVIEW : DARK_PREVIEW), ...colors, swatch, textured: !!texture }
}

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
    light: { ...LIGHT_PREVIEW, sidebar: '#f7e8d9', accent: '#a6430e', info: '#2b4f86' },
    dark: { ...DARK_PREVIEW, sidebar: '#262c38', surface: '#303745', accent: '#ff9c61', info: '#9db4d9' },
  },
  ...GRADIENT_THEMES.map((theme) => ({
    id: theme.id,
    label: theme.label,
    light: gradientPreview(theme, 'light'),
    dark: gradientPreview(theme, 'dark'),
  })),
]

export function colorThemePreview(id: ColorThemeId, appearance: ColorThemeAppearance): ThemePreviewColors {
  const theme = COLOR_THEMES.find((entry) => entry.id === id) ?? COLOR_THEMES[0]
  return theme[appearance]
}

/** A soft orb of the palette: its canvas, lit by the accent and the info color. */
export function themeOrb(colors: ThemePreviewColors, appearance: ColorThemeAppearance): string {
  if (colors.swatch) return colors.swatch
  const [accentAt, infoAt, base] =
    appearance === 'light' ? ['72% 22%', '18% 82%', '#ffffff'] : ['28% 78%', '82% 18%', '#09090b']
  return [
    `radial-gradient(circle at ${accentAt} in oklab, ${colors.accent} 0%, color-mix(in oklab, ${colors.accent} 60%, transparent) 28%, transparent 62%)`,
    `radial-gradient(circle at ${infoAt} in oklab, color-mix(in oklab, ${colors.info} 70%, transparent) 0%, transparent 60%)`,
    `color-mix(in oklab, ${colors.canvas} 80%, ${base})`,
  ].join(', ')
}

export function themePaletteCss(theme: (typeof COLOR_THEMES)[number]): string {
  function palette(selector: string, colors: ThemePreviewColors) {
    return `${selector} {
  --solus-container-bg: ${colors.canvas};
  --solus-sidebar-bg: ${colors.sidebar};
  --solus-accent: ${colors.accent};
  --solus-info: ${colors.info};
}`
  }
  return [palette(':root:not(.dark)', theme.light), palette(':root.dark', theme.dark)].join('\n\n')
}
