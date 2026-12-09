import { onBrowserQuoteSelection } from './quoted-reply'
import type { LocalApi } from './host-api'
import { NATIVE_ONLY_SOLUS_METHODS } from './native-api-overlay'

type GeneratedApiMethod = (() => () => void) | (() => Promise<never>)

const NATIVE_ONLY_METHODS = new Set<string>(NATIVE_ONLY_SOLUS_METHODS)

export function createNoHostSolusApi(): LocalApi {
  const overrides: Partial<LocalApi> = {
    getPlatform: () => 'web',
    getPathForFile: () => '',
    setQuoteContext: () => {},
    onQuoteSelection: onBrowserQuoteSelection,
    onAskSelectionInNewSession: () => () => {},
    onOpenSelectedLink: () => () => {},
    openExternal: (url: string): Promise<boolean> => {
      window.open(url, '_blank', 'noopener')
      return Promise.resolve(true)
    },
  }
  const generated = new Map<string, GeneratedApiMethod>()

  const proxy = new Proxy(overrides, {
    get(target, property) {
      const propertyName = String(property)
      const override = Object.entries(target).find(([key]) => key === propertyName)?.[1]
      if (override instanceof Function) return override

      if (NATIVE_ONLY_METHODS.has(propertyName)) return undefined

      const cached = generated.get(propertyName)
      if (cached) return cached

      const method = propertyName.startsWith('on')
        ? () => () => {}
        : () => new Promise<never>(() => {})
      generated.set(propertyName, method)
      return method
    },
  })
  return proxy as LocalApi
}
