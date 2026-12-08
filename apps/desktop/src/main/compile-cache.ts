import { enableCompileCache } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'


export interface CompileCacheHost {
  platform: NodeJS.Platform
  xdgCacheHome: string | undefined
  homeDir: () => string
  tempDir: () => string
}

const processHost: CompileCacheHost = {
  platform: process.platform,
  xdgCacheHome: process.env.XDG_CACHE_HOME,
  homeDir: homedir,
  tempDir: tmpdir,
}

export function compileCacheDir(host: CompileCacheHost = processHost): string {
  const cacheRoot = host.platform === 'linux'
    ? host.xdgCacheHome || join(host.homeDir(), '.cache')
    : host.platform === 'darwin'
      ? join(host.homeDir(), 'Library', 'Caches')
      : host.tempDir()
  return join(cacheRoot, 'solus', 'compile-cache')
}

export function startCompileCache(
  isPackaged: boolean,
  enable: (directory: string) => void =enableCompileCache,
  host: CompileCacheHost = processHost,
): void {
  if (!isPackaged) return
  try {
    enable(compileCacheDir(host))
  } catch {
  }
}
