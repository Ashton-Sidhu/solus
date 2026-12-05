import type { LocalApi } from './host-api'

export const localApi: LocalApi = new Proxy(
  {} as LocalApi,
  {
    get(_target, property) {
      const key = property as keyof LocalApi
      const clientWindow = globalThis.window as (Window & {
        solus?: LocalApi
        solusNative?: Pick<LocalApi, 'getPlatform'>
      }) | undefined
      if (key === 'getPlatform' && !clientWindow?.solus?.getPlatform) return clientWindow?.solusNative?.getPlatform
      return clientWindow?.solus?.[key]
    },
  },
)
