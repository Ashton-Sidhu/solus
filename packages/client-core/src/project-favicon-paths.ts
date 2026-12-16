import { joinHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'

const FAVICON_FILENAMES = [
  'favicon.ico',
  'favicon.svg',
  'favicon.png',
  'favicon.webp',
  'favicon.jpg',
  'favicon.jpeg',
]

const NESTED_FAVICON_PATHS = [
  'public/favicon.ico',
  'static/favicon.ico',
  'apps/web/public/favicon.ico',
  'static/favicon.svg',
  'static/favicon.png',
  'src/lib/assets/favicon.svg',
]

export function faviconCandidatePaths(projectRoot: string): string[] {
  return [...FAVICON_FILENAMES, ...NESTED_FAVICON_PATHS].map((name) => joinHostPath(projectRoot, name))
}

export function normalizedProjectRoot(projectRoot: string): string {
  return trimTrailingSeparators(projectRoot)
}
