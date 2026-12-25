import { onBrowserQuoteSelection } from './quoted-reply'
import type { LocalApi } from './host-api'

export function createNoHostSolusApi(): Partial<LocalApi> {
  return {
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
}
