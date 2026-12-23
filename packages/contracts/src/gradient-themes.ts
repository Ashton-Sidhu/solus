import { ALTITUDE_THEMES } from '@solus/contracts/altitude-themes'

// Damir's textured gradients, in source order. https://x.com/heydamir/status/2127852614994075657
export const TEXTURED_THEMES = [
  {
    id: 'indigo-hour', label: 'Indigo Hour',
    stops: ['#23284f', '#403d6e', '#826897', '#dba29e', '#f4c99e'], ink: '#ffffff',
    light: { canvas: '#faf4fa', sidebar: '#ddc9e8', accent: '#54356f', info: '#704051' },
    dark: { canvas: '#201934', sidebar: '#41335c', accent: '#f0acc4', info: '#f4c99e' },
  },
  {
    id: 'cedar-smoke', label: 'Cedar Smoke',
    stops: ['#1e1a17', '#3a312a', '#685b50', '#a09487', '#cfc6ba'], ink: '#ffffff',
    light: { canvas: '#f8f4ed', sidebar: '#d9caba', accent: '#624434', info: '#554940' },
    dark: { canvas: '#201b17', sidebar: '#41352d', accent: '#e6c7a9', info: '#cfc6ba' },
  },
  {
    id: 'moon-haze', label: 'Moon Haze',
    stops: ['#3a404e', '#a19d98', '#e2d8c7', '#747883', '#232836'], ink: '#232836',
    light: { canvas: '#faf8f1', sidebar: '#e3dbca', accent: '#444b5e', info: '#635347' },
    dark: { canvas: '#20232b', sidebar: '#3a404e', accent: '#e2d8c7', info: '#c1c9df' },
  },
  {
    id: 'kyoto-dusk', label: 'Kyoto Dusk',
    stops: ['#0a1633', '#1e3d6e', '#8294a8', '#ebae7e', '#e66c27'], ink: '#0a1633',
    light: { canvas: '#fff6ee', sidebar: '#cad9ec', accent: '#933d10', info: '#1e3d6e' },
    dark: { canvas: '#0e1930', sidebar: '#1e3d60', accent: '#ffa562', info: '#b8d4ff' },
  },
  {
    id: 'harbor-dawn', label: 'Harbor Dawn',
    stops: ['#0f1a30', '#263953', '#62687c', '#b28887', '#d9ab9e'], ink: '#ffffff',
    light: { canvas: '#fbf3f2', sidebar: '#e5ccc9', accent: '#783e4e', info: '#334560' },
    dark: { canvas: '#171e2e', sidebar: '#303c54', accent: '#e8b4a8', info: '#bdc9e5' },
  },
  {
    id: 'moss-light', label: 'Moss Light',
    stops: ['#dfe3d3', '#a6b79c', '#5d765d', '#223225', '#090d0a'], ink: '#ffffff',
    light: { canvas: '#f5f8ef', sidebar: '#cddcc1', accent: '#2a502e', info: '#42542d' },
    dark: { canvas: '#131c15', sidebar: '#293f2c', accent: '#b3d59c', info: '#dfe3d3' },
  },
  {
    id: 'yuzu-grove', label: 'Yuzu Grove',
    stops: ['#f3efd2', '#e9dea1', '#cfc770', '#99a454', '#5b6e3b'], ink: '#222915',
    light: { canvas: '#fffbed', sidebar: '#ece4a9', accent: '#495923', info: '#705314' },
    dark: { canvas: '#212416', sidebar: '#414823', accent: '#e3da77', info: '#c9de8e' },
  },
  {
    id: 'aurora-field', label: 'Aurora Field',
    stops: ['#8aaedb', '#9bc79f', '#487f48', '#0f271a', '#050807'], ink: '#ffffff',
    light: { canvas: '#effaf4', sidebar: '#bfe6ca', accent: '#19552f', info: '#224d79' },
    dark: { canvas: '#0a1c16', sidebar: '#143e29', accent: '#91e4aa', info: '#9dcaff' },
  },
  {
    id: 'sage-horizon', label: 'Sage Horizon',
    stops: ['#0e1a31', '#2b4872', '#7c9fc4', '#9dbb87', '#6f9658'], ink: '#0e1a31',
    light: { canvas: '#f3f8f7', sidebar: '#d3e5d0', accent: '#25456e', info: '#385831' },
    dark: { canvas: '#111f2b', sidebar: '#293e4a', accent: '#c1dc9a', info: '#a7ccfa' },
  },
  {
    id: 'kelp-forest', label: 'Kelp Forest',
    stops: ['#08130f', '#15332f', '#51664d', '#a5a36e', '#e3d7a4'], ink: '#ffffff',
    light: { canvas: '#f9f8ea', sidebar: '#d8dcab', accent: '#214d43', info: '#61531d' },
    dark: { canvas: '#101f1d', sidebar: '#1b3932', accent: '#e3d7a4', info: '#9acaba' },
  },
  {
    id: 'low-tide', label: 'Low Tide',
    stops: ['#c8d5c7', '#86b1ac', '#3e767e', '#173c4a', '#0a1a24'], ink: '#ffffff',
    light: { canvas: '#eef9f8', sidebar: '#bde2df', accent: '#13545e', info: '#244c6e' },
    dark: { canvas: '#0b1e25', sidebar: '#153f49', accent: '#94d8d3', info: '#c8d5c7' },
  },
  {
    id: 'fuji-morning', label: 'Fuji Morning',
    stops: ['#f4eae2', '#ecc8b8', '#c0b7be', '#7989a7', '#3e5079'], ink: '#202338',
    light: { canvas: '#fff7f4', sidebar: '#f1d7cc', accent: '#3e5079', info: '#834943' },
    dark: { canvas: '#242439', sidebar: '#40425f', accent: '#f4c6b0', info: '#c1ccea' },
  },
  {
    id: 'snow-country', label: 'Snow Country',
    stops: ['#d6dadf', '#c7cdd4', '#9ba2ac', '#59606b', '#252a32'], ink: '#171e29',
    light: { canvas: '#f7f8fa', sidebar: '#d6dadf', accent: '#343e4d', info: '#3d5066' },
    dark: { canvas: '#191c21', sidebar: '#343941', accent: '#d6dadf', info: '#b5cced' },
  },
  {
    id: 'lantern-dusk', label: 'Lantern Dusk',
    stops: ['#28344f', '#65637a', '#c1ac9a', '#bda6a3', '#8e939e'], ink: '#252538',
    light: { canvas: '#fbf6f1', sidebar: '#e3d1c2', accent: '#544569', info: '#533e30' },
    dark: { canvas: '#242331', sidebar: '#413b50', accent: '#f7d19b', info: '#d2c6f5' },
  },
  {
    id: 'tottori-dunes', label: 'Tottori Dunes',
    stops: ['#1a2b4a', '#476285', '#b2b4af', '#cca371', '#a9733f'], ink: '#1a2b4a',
    light: { canvas: '#fff8ec', sidebar: '#ecd4ae', accent: '#75471d', info: '#344f72' },
    dark: { canvas: '#241d18', sidebar: '#493625', accent: '#f1c185', info: '#b3cff4' },
  },
  {
    id: 'autumn-ridge', label: 'Autumn Ridge',
    stops: ['#24160f', '#5d2e1c', '#a45631', '#d38d5c', '#eac08c'], ink: '#ffffff',
    light: { canvas: '#fff4e8', sidebar: '#f2c7a3', accent: '#78361b', info: '#634423' },
    dark: { canvas: '#27170f', sidebar: '#542e1d', accent: '#f3b075', info: '#eac08c' },
  },
  {
    id: 'persimmon-haze', label: 'Persimmon Haze',
    stops: ['#c4ccd3', '#d3beb8', '#e0a68f', '#e28058', '#d45530'], ink: '#351c13',
    light: { canvas: '#fff3ed', sidebar: '#fbc6b0', accent: '#902e12', info: '#4b475b' },
    dark: { canvas: '#301916', sidebar: '#5c2c23', accent: '#ffa481', info: '#d8c1be' },
  },
  {
    id: 'plum-ember', label: 'Plum Ember',
    stops: ['#2a0e16', '#8f302b', '#bb866c', '#8cbbc4', '#d8d3dc'], ink: '#2a0e16',
    light: { canvas: '#fdf4f6', sidebar: '#eac5d2', accent: '#791f36', info: '#22515c' },
    dark: { canvas: '#280f1c', sidebar: '#501f33', accent: '#f0abb1', info: '#9cd5dc' },
  },
  {
    id: 'shrine-gate', label: 'Shrine Gate',
    stops: ['#10121e', '#2d1827', '#7c2d32', '#c57b71', '#e2d3ce'], ink: '#ffffff',
    light: { canvas: '#fcf4f1', sidebar: '#e6c1bb', accent: '#761b28', info: '#48354d' },
    dark: { canvas: '#1d111a', sidebar: '#481b27', accent: '#f99787', info: '#e2d3ce' },
  },
  {
    id: 'red-horizon', label: 'Red Horizon',
    stops: ['#0c0b0c', '#7a2621', '#d7585e', '#eeb0bd', '#c2c6cd'], ink: '#19090b',
    light: { canvas: '#fff3f6', sidebar: '#ffc7d1', accent: '#8d182e', info: '#5b3745' },
    dark: { canvas: '#1a1014', sidebar: '#511a20', accent: '#ff98a3', info: '#eeb0bd' },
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
