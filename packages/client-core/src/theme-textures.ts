import type { TEXTURED_THEMES } from '@solus/contracts/gradient-themes'

type Texture = { width: number; height: number; path: string }

// Each path tiles at the same scale in the browser and the native SVG previews.
function tile(width: number, height: number, path: string): Texture {
  return { width, height, path }
}

const textures = {
  'indigo-hour': tile(7, 7, 'M0 0h1L0 1zM7 0v1L1 7H0z'),
  'cedar-smoke': tile(28, 5, 'M0 2Q7 0 14 2T28 2v1Q21 5 14 3T0 3z'),
  'moon-haze': tile(13, 11, 'M1 1h1v1H1zM8 2h1v1H8zM4 5h1v1H4zM11 7h1v1h-1zM2 9h1v1H2zM7 8h.6v.6H7z'),
  'kyoto-dusk': tile(10, 14, 'M2 1h1v5H2zM6 1h3v5H6zM7 2v3h1V2zM1 8h3v5H1zM2 9v3h1V9zM7 8h1v5H7z'),
  'harbor-dawn': tile(6, 6, 'M3 1a2 2 0 1 0 .01 0M3 2a1 1 0 1 1-.01 0'),
  'moss-light': tile(6, 6, 'M0 0h1L0 1zM6 0v1L1 6H0zM0 3h1l3 3H3z'),
  'yuzu-grove': tile(10, 9, 'M2.5 0 5 4H0zM7.5 4.5 10 8.5H5z'),
  'aurora-field': tile(5, 5, 'M1 1h3v3H1z'),
  'sage-horizon': tile(8, 7, 'M2 0l1.5 1v1.5L2 3.5l-1.5-1V1zM6 3.5l1.5 1V6L6 7 4.5 6V4.5z'),
  'kelp-forest': tile(7, 7, 'M0 0h1.5v7H0z'),
  'low-tide': tile(22, 6, 'M0 2.5Q5.5-1 11 2.5T22 2.5v1Q16.5 7 11 3.5T0 3.5z'),
  'fuji-morning': tile(52, 19, 'M0 9C9 9 15 2 26 6S43 15 52 9v2C43 17 37 12 26 8S9 11 0 11z'),
  'snow-country': tile(20, 8, 'M1 3h1v1H1zM5 3h3v1H5zM10 3h5v1h-5zM12 1h1v5h-1zM17 1h1v5h-1zM16 2h3v1h-3zM16 4h3v1h-3z'),
  'lantern-dusk': tile(10, 12, 'M1 1h1.5v1.5H1zM4 4h1.5v1.5H4zM1 7h1.5v1.5H1zM7 1h1.5v1.5H7zM7 7h1.5v1.5H7z'),
  'tottori-dunes': tile(11, 9, 'M1 1h2v1H1zM6 3l2-2 .8.8-2 2zM3 6l1-1 1 1-1 1zM8 7h2v1H8z'),
  'autumn-ridge': tile(6, 6, 'M3 1l2 2-2 2-2-2z'),
  'persimmon-haze': tile(6, 6, 'M0 0h2v2H0zM3 3h2v2H3zM3 0h1v1H3zM0 3h1v1H0z'),
  'plum-ember': tile(6, 6, 'M0 0h3v3H0zM3 3h3v3H3z'),
  'shrine-gate': tile(5, 4, 'M0 0h1v4H0zM2 0h2v1H2z'),
  'red-horizon': tile(8, 8, 'M2 0a2 2 0 1 0 .01 0M6 4a2 2 0 1 0 .01 0'),
} satisfies Record<(typeof TEXTURED_THEMES)[number]['id'], Texture>

const byTheme = new Map(Object.entries(textures))

export function themeTexture(id: string) {
  return byTheme.get(id)
}
