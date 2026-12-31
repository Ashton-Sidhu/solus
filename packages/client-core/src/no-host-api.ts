import type { LocalApi } from './host-api'

export function createNoHostSolusApi(): Partial<LocalApi> {
  return {
    getPlatform: () => 'web',
    getPathForFile: () => '',
    openExternal: (url: string): Promise<boolean> => {
      window.open(url, '_blank', 'noopener')
      return Promise.resolve(true)
    },
  }
}
