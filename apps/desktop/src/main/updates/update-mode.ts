export function desktopUpdateMode(platform: string, packaged: boolean, appImage?: string): 'automatic' | 'manual' | 'development' {
  if (!packaged) return 'development'
  return platform === 'linux' && !appImage ? 'manual' : 'automatic'
}
