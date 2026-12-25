import { ALTITUDE_THEMES } from '@solus/contracts/altitude-themes'

// Damir's textured gradients, in source order. https://x.com/heydamir/status/2127852614994075657
export const TEXTURED_THEMES = [
  {
    id: 'indigo-hour', label: 'Indigo Hour',
    stops: ['#23284f', '#403d6e', '#826897', '#dba29e', '#f4c99e'], ink: '#ffffff',
    light: { canvas: '#fcf9fc', sidebar: '#e8dbf0', accent: '#54356e', info: '#6f4051', placeholder: '#5f5b62' },
    dark: {
      canvas: '#191329', sidebar: '#34294a', accent: '#f0acc4', info: '#f4c99e',
      surface: '#3d374c', border: '#787086', secondaryText: '#d3d1d8', placeholder: '#aca8b5',
    },
  },
  {
    id: 'cedar-smoke', label: 'Cedar Smoke',
    stops: ['#1e1a17', '#3a312a', '#685b50', '#a09487', '#cfc6ba'], ink: '#ffffff',
    light: { canvas: '#fbf9f5', sidebar: '#e6dbd1', accent: '#614434', info: '#544940', placeholder: '#5e5a58' },
    dark: {
      canvas: '#191512', sidebar: '#372c26', accent: '#e6c7a9', info: '#cfc6ba',
      surface: '#3f3935', border: '#79726d', secondaryText: '#d4d2d0', placeholder: '#ada9a6',
    },
  },
  {
    id: 'moon-haze', label: 'Moon Haze',
    stops: ['#3a404e', '#a19d98', '#e2d8c7', '#747883', '#232836'], ink: '#232836',
    light: { canvas: '#fcfbf8', sidebar: '#ece7db', accent: '#444b5d', info: '#625347', placeholder: '#63615e' },
    dark: {
      canvas: '#15161c', sidebar: '#2a2e39', accent: '#e2d8c7', info: '#c1c9df',
      surface: '#383a41', border: '#71747b', secondaryText: '#d1d2d4', placeholder: '#a8aaae',
    },
  },
  {
    id: 'kyoto-dusk', label: 'Kyoto Dusk',
    stops: ['#0a1633', '#1e3d6e', '#8294a8', '#ebae7e', '#e66c27'], ink: '#0a1633',
    light: { canvas: '#fffaf6', sidebar: '#dbe6f2', accent: '#923d10', info: '#1e3d6d', placeholder: '#5d6063' },
    dark: {
      canvas: '#0b1325', sidebar: '#162e48', accent: '#ffa562', info: '#b8d4ff',
      surface: '#2a3a4b', border: '#637485', secondaryText: '#cbd1d6', placeholder: '#9fa9b3',
    },
  },
  {
    id: 'harbor-dawn', label: 'Harbor Dawn',
    stops: ['#0f1a30', '#263953', '#62687c', '#b28887', '#d9ab9e'], ink: '#ffffff',
    light: { canvas: '#fdf9f8', sidebar: '#eedddb', accent: '#773e4e', info: '#33455f', placeholder: '#615c5c' },
    dark: {
      canvas: '#111622', sidebar: '#252e41', accent: '#e8b4a8', info: '#bdc9e5',
      surface: '#343a46', border: '#6e7480', secondaryText: '#d0d2d6', placeholder: '#a6a9b1',
    },
  },
  {
    id: 'moss-light', label: 'Moss Light',
    stops: ['#dfe3d3', '#a6b79c', '#5d765d', '#223225', '#090d0a'], ink: '#ffffff',
    light: { canvas: '#fafbf7', sidebar: '#dee8d5', accent: '#2a4f2e', info: '#42532d', placeholder: '#5e605b' },
    dark: {
      canvas: '#0f1510', sidebar: '#203022', accent: '#b3d59c', info: '#dfe3d3',
      surface: '#303b31', border: '#6a756b', secondaryText: '#ccd0cd', placeholder: '#a2a9a3',
    },
  },
  {
    id: 'yuzu-grove', label: 'Yuzu Grove',
    stops: ['#f3efd2', '#e9dea1', '#cfc770', '#99a454', '#5b6e3b'], ink: '#222915',
    light: { canvas: '#fffdf5', sidebar: '#f2edc5', accent: '#495823', info: '#6f5314', placeholder: '#666459' },
    dark: {
      canvas: '#16170e', sidebar: '#2c3018', accent: '#e3da77', info: '#c9de8e',
      surface: '#393c2b', border: '#727564', secondaryText: '#d2d3cd', placeholder: '#a9aba1',
    },
  },
  {
    id: 'aurora-field', label: 'Aurora Field',
    stops: ['#8aaedb', '#9bc79f', '#487f48', '#0f271a', '#050807'], ink: '#ffffff',
    light: { canvas: '#f7fcf9', sidebar: '#d4eedb', accent: '#19542f', info: '#224d78', placeholder: '#5c635e' },
    dark: {
      canvas: '#081511', sidebar: '#103221', accent: '#91e4aa', info: '#9dcaff',
      surface: '#263d32', border: '#60766b', secondaryText: '#c9d1cd', placeholder: '#9caba3',
    },
  },
  {
    id: 'sage-horizon', label: 'Sage Horizon',
    stops: ['#0e1a31', '#2b4872', '#7c9fc4', '#9dbb87', '#6f9658'], ink: '#0e1a31',
    light: { canvas: '#f9fbfb', sidebar: '#e2eee0', accent: '#25456d', info: '#385731', placeholder: '#616460' },
    dark: {
      canvas: '#0d1821', sidebar: '#21313b', accent: '#c1dc9a', info: '#a7ccfa',
      surface: '#323c42', border: '#6b767c', secondaryText: '#d0d3d5', placeholder: '#a5abaf',
    },
  },
  {
    id: 'kelp-forest', label: 'Kelp Forest',
    stops: ['#08130f', '#15332f', '#51664d', '#a5a36e', '#e3d7a4'], ink: '#ffffff',
    light: { canvas: '#fcfbf4', sidebar: '#e5e8c7', accent: '#214c43', info: '#60531d', placeholder: '#606057' },
    dark: {
      canvas: '#0d1817', sidebar: '#18332d', accent: '#e3d7a4', info: '#9acaba',
      surface: '#2b3e3a', border: '#657773', secondaryText: '#ced4d2', placeholder: '#a1aca9',
    },
  },
  {
    id: 'low-tide', label: 'Low Tide',
    stops: ['#c8d5c7', '#86b1ac', '#3e767e', '#173c4a', '#0a1a24'], ink: '#ffffff',
    light: { canvas: '#f6fcfb', sidebar: '#d3ecea', accent: '#13545d', info: '#244c6d', placeholder: '#5c6262' },
    dark: {
      canvas: '#09171d', sidebar: '#11323b', accent: '#94d8d3', info: '#c8d5c7',
      surface: '#273d42', border: '#61777c', secondaryText: '#cbd3d4', placeholder: '#9eabaf',
    },
  },
  {
    id: 'fuji-morning', label: 'Fuji Morning',
    stops: ['#f4eae2', '#ecc8b8', '#c0b7be', '#7989a7', '#3e5079'], ink: '#202338',
    light: { canvas: '#fffbf9', sidebar: '#f6e4dd', accent: '#3e5078', info: '#824943', placeholder: '#66605e' },
    dark: {
      canvas: '#151522', sidebar: '#2b2d41', accent: '#f4c6b0', info: '#c1ccea',
      surface: '#383946', border: '#717380', secondaryText: '#d1d2d6', placeholder: '#a8a9b1',
    },
  },
  {
    id: 'snow-country', label: 'Snow Country',
    stops: ['#d6dadf', '#c7cdd4', '#9ba2ac', '#59606b', '#252a32'], ink: '#171e29',
    light: { canvas: '#fbfbfc', sidebar: '#e4e6ea', accent: '#343e4c', info: '#3d5065', placeholder: '#606062' },
    dark: {
      canvas: '#13161a', sidebar: '#2a2e35', accent: '#d6dadf', info: '#b5cced',
      surface: '#383a3e', border: '#717378', secondaryText: '#d1d2d3', placeholder: '#a8aaac',
    },
  },
  {
    id: 'lantern-dusk', label: 'Lantern Dusk',
    stops: ['#28344f', '#65637a', '#c1ac9a', '#bda6a3', '#8e939e'], ink: '#252538',
    light: { canvas: '#fdfaf8', sidebar: '#ece0d6', accent: '#544568', info: '#523e30', placeholder: '#615d5a' },
    dark: {
      canvas: '#16161f', sidebar: '#312c3c', accent: '#f7d19b', info: '#d2c6f5',
      surface: '#3b3943', border: '#76727d', secondaryText: '#d3d2d5', placeholder: '#aba9af',
    },
  },
  {
    id: 'tottori-dunes', label: 'Tottori Dunes',
    stops: ['#1a2b4a', '#476285', '#b2b4af', '#cca371', '#a9733f'], ink: '#1a2b4a',
    light: { canvas: '#fffbf5', sidebar: '#f2e2c9', accent: '#74471d', info: '#344f71', placeholder: '#635e57' },
    dark: {
      canvas: '#1b1512', sidebar: '#3b2b1e', accent: '#f1c185', info: '#b3cff4',
      surface: '#42382f', border: '#7c7269', secondaryText: '#d4d1ce', placeholder: '#aea8a2',
    },
  },
  {
    id: 'autumn-ridge', label: 'Autumn Ridge',
    stops: ['#24160f', '#5d2e1c', '#a45631', '#d38d5c', '#eac08c'], ink: '#ffffff',
    light: { canvas: '#fff9f3', sidebar: '#f6d9c1', accent: '#77361b', info: '#624423', placeholder: '#635a54' },
    dark: {
      canvas: '#1e120c', sidebar: '#442618', accent: '#f3b075', info: '#eac08c',
      surface: '#48352b', border: '#826f65', secondaryText: '#d6cfcc', placeholder: '#b2a6a0',
    },
  },
  {
    id: 'persimmon-haze', label: 'Persimmon Haze',
    stops: ['#c4ccd3', '#d3beb8', '#e0a68f', '#e28058', '#d45530'], ink: '#351c13',
    light: { canvas: '#fff9f5', sidebar: '#fcd9ca', accent: '#8f2e12', info: '#4b475a', placeholder: '#645b57' },
    dark: {
      canvas: '#241210', sidebar: '#4a241c', accent: '#ffa481', info: '#d8c1be',
      surface: '#4d342f', border: '#886e69', secondaryText: '#d9d0cf', placeholder: '#b6a6a3',
    },
  },
  {
    id: 'plum-ember', label: 'Plum Ember',
    stops: ['#2a0e16', '#8f302b', '#bb866c', '#8cbbc4', '#d8d3dc'], ink: '#2a0e16',
    light: { canvas: '#fef9fa', sidebar: '#f1d8e1', accent: '#781f36', info: '#22515b', placeholder: '#615a5d' },
    dark: {
      canvas: '#1f0b15', sidebar: '#491c2f', accent: '#f0abb1', info: '#9cd5dc',
      surface: '#4d2e3b', border: '#866975', secondaryText: '#d5cbcf', placeholder: '#b3a1a9',
    },
  },
  {
    id: 'shrine-gate', label: 'Shrine Gate',
    stops: ['#10121e', '#2d1827', '#7c2d32', '#c57b71', '#e2d3ce'], ink: '#ffffff',
    light: { canvas: '#fdf9f8', sidebar: '#eed5d1', accent: '#751b28', info: '#48354c', placeholder: '#5e5756' },
    dark: {
      canvas: '#160d13', sidebar: '#491c28', accent: '#f99787', info: '#e2d3ce',
      surface: '#4c2e35', border: '#866870', secondaryText: '#d4cacd', placeholder: '#b3a0a5',
    },
  },
  {
    id: 'red-horizon', label: 'Red Horizon',
    stops: ['#0c0b0c', '#7a2621', '#d7585e', '#eeb0bd', '#c2c6cd'], ink: '#19090b',
    light: { canvas: '#fff9fa', sidebar: '#ffd9e0', accent: '#8c182e', info: '#5a3745', placeholder: '#665b5e' },
    dark: {
      canvas: '#130c0f', sidebar: '#4c181e', accent: '#ff98a3', info: '#eeb0bd',
      surface: '#4f2b2f', border: '#88666a', secondaryText: '#d4c8c9', placeholder: '#b49ea0',
    },
  },
] as const

// Dev Patel's Apricot × Deep Teal palette. https://x.com/DevDsgn/status/2135462117058994455
const KOI_POND = {
  id: 'apricot-teal', label: 'Koi Pond',
  stops: ['#071617', '#003f46', '#00565f', '#176165', '#ffb488'], ink: '#ffffff',
  light: {
    canvas: '#fffcf9', sidebar: '#fce5d3', accent: '#00565a', info: '#9b421f',
    placeholder: '#686457', preview: ['#00565a', '#28817b', '#ffbd78', '#fce5d3'],
  },
  dark: {
    canvas: '#071617', sidebar: '#0e3434', accent: '#ffbd78', info: '#93e7e0',
    surface: '#1f3b3c', border: '#5a7b79', secondaryText: '#b9cfca',
    placeholder: '#8fa9a5', preview: ['#071617', '#003f46', '#006464', '#ffbd78'],
  },
} as const

// Alex Cristache's Natural Indigo and Blaze Orange. https://x.com/alexcristache/status/2135409464731914521
const AFTERGLOW = {
  id: 'indigo-orange', label: 'Afterglow',
  stops: ['#003740', '#fe6700', '#ff8d43', '#ffb476', '#ffd09f'], ink: '#001d29',
  light: {
    canvas: '#fbfcff', sidebar: '#e1e9fa', accent: '#a83f00', info: '#2f4a80',
    placeholder: '#606677', preview: ['#23396b', '#637cba', '#ff8a3d', '#ffdbbb'],
  },
  dark: {
    canvas: '#080e1c', sidebar: '#192c4c', accent: '#ff8a3d', info: '#9ed9ff',
    surface: '#243452', border: '#5a7199', secondaryText: '#bccae2',
    placeholder: '#909fbd', preview: ['#080e1c', '#23396b', '#425694', '#fe6700'],
  },
} as const

export const GRADIENT_THEMES = [KOI_POND, AFTERGLOW, ...ALTITUDE_THEMES, ...TEXTURED_THEMES] as const
export const GRADIENT_THEME_IDS = GRADIENT_THEMES.map((theme) => theme.id)

export function gradientPreviewStops(theme: (typeof GRADIENT_THEMES)[number], appearance: 'light' | 'dark') {
  const colors = theme[appearance]
  if ('preview' in colors) return colors.preview
  const midtone = theme.stops[2]
  return appearance === 'light'
    ? [colors.accent, midtone, colors.sidebar, colors.canvas] as const
    : [colors.canvas, colors.sidebar, midtone, colors.accent] as const
}
