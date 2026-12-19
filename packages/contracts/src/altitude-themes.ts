// Four vertical stops from Yasir's Altitude series. Interface colors are tuned for each appearance.
export const ALTITUDE_THEMES = [
  {
    id: 'sunrise', label: 'Sunrise',
    stops: ['#fee2ce', '#fdd2c7', '#fca3a4', '#e78da5'], ink: '#101c33',
    light: { canvas: '#fff5ec', sidebar: '#ffd4bf', accent: '#a63659', info: '#9b492b' },
    dark: { canvas: '#271a20', sidebar: '#502933', accent: '#fca3a4', info: '#fee2ce' },
  },
  {
    id: 'cloud-line', label: 'Cloud Line',
    stops: ['#b7e3fb', '#abe0fd', '#b7cafa', '#e4c3ea'], ink: '#101c33',
    light: { canvas: '#f7f6ff', sidebar: '#e3dcfc', accent: '#73519b', info: '#33669a' },
    dark: { canvas: '#212232', sidebar: '#383857', accent: '#e4c3ea', info: '#abe0fd' },
  },
  {
    id: 'cruising', label: 'Cruising',
    stops: ['#64c5fc', '#59befd', '#4b9ef4', '#3a86eb'], ink: '#101c33',
    light: { canvas: '#effaff', sidebar: '#bfe9fc', accent: '#0962b7', info: '#036a89' },
    dark: { canvas: '#0b2331', sidebar: '#0c4058', accent: '#64c5fc', info: '#92dffb' },
  },
  {
    id: 'stratosphere', label: 'Stratosphere',
    stops: ['#6f96f0', '#628dec', '#626ace', '#4854b7'], ink: '#ffffff',
    light: { canvas: '#f2f4ff', sidebar: '#c8d3ff', accent: '#4450b0', info: '#3256a6' },
    dark: { canvas: '#191c38', sidebar: '#303668', accent: '#a8afff', info: '#90b6ff' },
  },
  {
    id: 'karman-line', label: 'Kármán Line',
    stops: ['#21569e', '#174a8d', '#123e82', '#0d306f'], ink: '#ffffff',
    light: { canvas: '#eff7fb', sidebar: '#c4ddea', accent: '#21569e', info: '#0d306f' },
    dark: { canvas: '#0d1b29', sidebar: '#163549', accent: '#80b6fc', info: '#b0d9ff' },
  },
  {
    id: 'low-orbit', label: 'Low Orbit',
    stops: ['#1c458e', '#113b7d', '#102c6a', '#0e235e'], ink: '#ffffff',
    light: { canvas: '#edf3ff', sidebar: '#bdd3ff', accent: '#1c458e', info: '#102c6a' },
    dark: { canvas: '#0c1836', sidebar: '#143571', accent: '#90abff', info: '#aecbff' },
  },
  {
    id: 'pleiades', label: 'Pleiades',
    stops: ['#443784', '#322b71', '#252266', '#1c1b5a'], ink: '#ffffff',
    light: { canvas: '#f6f1ff', sidebar: '#d9c9ff', accent: '#443784', info: '#252266' },
    dark: { canvas: '#1d1538', sidebar: '#392769', accent: '#b6a1ff', info: '#a4aafa' },
  },
  {
    id: 'orion-nebula', label: 'Orion Nebula',
    stops: ['#5c3976', '#4e2f6a', '#2a1e56', '#1d164d'], ink: '#ffffff',
    light: { canvas: '#fff3fc', sidebar: '#f1ccea', accent: '#5c3976', info: '#402e83' },
    dark: { canvas: '#26152e', sidebar: '#4b2352', accent: '#d7a3ec', info: '#b6a4ff' },
  },
  {
    id: 'andromeda', label: 'Andromeda',
    stops: ['#283167', '#19234f', '#0a1845', '#061242'], ink: '#ffffff',
    light: { canvas: '#f2f2fa', sidebar: '#cfd0e7', accent: '#283167', info: '#19234f' },
    dark: { canvas: '#111326', sidebar: '#22254a', accent: '#9aacf3', info: '#c4ceff' },
  },
  {
    id: 'edge-of-light', label: 'Edge of Light',
    stops: ['#0d1d46', '#051333', '#02102f', '#000b29'], ink: '#ffffff',
    light: { canvas: '#f4f7fb', sidebar: '#d7e0ed', accent: '#0d1d46', info: '#344671' },
    dark: { canvas: '#050b19', sidebar: '#091635', accent: '#c2d7ff', info: '#96b2e8' },
  },
] as const

export const ALTITUDE_THEME_IDS = ALTITUDE_THEMES.map((theme) => theme.id)
