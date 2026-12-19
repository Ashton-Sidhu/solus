// Four vertical stops from Yasir's Altitude series. Interface colors are tuned for each appearance.
export const ALTITUDE_THEMES = [
  {
    id: 'sunrise', label: 'Sunrise',
    stops: ['#fee2ce', '#fdd2c7', '#fca3a4', '#e78da5'], ink: '#101c33',
    light: { accent: '#ae3c60', info: '#9b492b' },
    dark: { accent: '#fca3a4', info: '#fee2ce' },
  },
  {
    id: 'cloud-line', label: 'Cloud Line',
    stops: ['#b7e3fb', '#abe0fd', '#b7cafa', '#e4c3ea'], ink: '#101c33',
    light: { accent: '#73519b', info: '#33669a' },
    dark: { accent: '#e4c3ea', info: '#abe0fd' },
  },
  {
    id: 'cruising', label: 'Cruising',
    stops: ['#64c5fc', '#59befd', '#4b9ef4', '#3a86eb'], ink: '#101c33',
    light: { accent: '#0962b7', info: '#036a89' },
    dark: { accent: '#64c5fc', info: '#92dffb' },
  },
  {
    id: 'stratosphere', label: 'Stratosphere',
    stops: ['#6f96f0', '#628dec', '#626ace', '#4854b7'], ink: '#ffffff',
    light: { accent: '#4854b7', info: '#395dae' },
    dark: { accent: '#a8afff', info: '#90b6ff' },
  },
  {
    id: 'karman-line', label: 'Kármán Line',
    stops: ['#21569e', '#174a8d', '#123e82', '#0d306f'], ink: '#ffffff',
    light: { accent: '#21569e', info: '#0d306f' },
    dark: { accent: '#80b6fc', info: '#b0d9ff' },
  },
  {
    id: 'low-orbit', label: 'Low Orbit',
    stops: ['#1c458e', '#113b7d', '#102c6a', '#0e235e'], ink: '#ffffff',
    light: { accent: '#1c458e', info: '#102c6a' },
    dark: { accent: '#90abff', info: '#aecbff' },
  },
  {
    id: 'pleiades', label: 'Pleiades',
    stops: ['#443784', '#322b71', '#252266', '#1c1b5a'], ink: '#ffffff',
    light: { accent: '#443784', info: '#252266' },
    dark: { accent: '#b6a1ff', info: '#a4aafa' },
  },
  {
    id: 'orion-nebula', label: 'Orion Nebula',
    stops: ['#5c3976', '#4e2f6a', '#2a1e56', '#1d164d'], ink: '#ffffff',
    light: { accent: '#5c3976', info: '#402e83' },
    dark: { accent: '#d7a3ec', info: '#b6a4ff' },
  },
  {
    id: 'andromeda', label: 'Andromeda',
    stops: ['#283167', '#19234f', '#0a1845', '#061242'], ink: '#ffffff',
    light: { accent: '#283167', info: '#19234f' },
    dark: { accent: '#9aacf3', info: '#c4ceff' },
  },
  {
    id: 'edge-of-light', label: 'Edge of Light',
    stops: ['#0d1d46', '#051333', '#02102f', '#000b29'], ink: '#ffffff',
    light: { accent: '#0d1d46', info: '#344671' },
    dark: { accent: '#c2d7ff', info: '#96b2e8' },
  },
] as const

export const ALTITUDE_THEME_IDS = ALTITUDE_THEMES.map((theme) => theme.id)
