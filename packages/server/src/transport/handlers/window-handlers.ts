import type { SolusServer } from '../server'
import type { AppGlobalShortcuts, SetAppGlobalShortcutsResult } from '@solus/contracts/types'

export interface WindowDeps {
  getAppGlobalShortcuts(): AppGlobalShortcuts
  setAppGlobalShortcuts(shortcuts: AppGlobalShortcuts): SetAppGlobalShortcutsResult
}

export function registerWindowHandlers(server: SolusServer, deps: WindowDeps): void {
  server.register('getAppGlobalShortcuts', () => {
    return deps.getAppGlobalShortcuts()
  })

  server.register('setAppGlobalShortcuts', (args) => {
    const [shortcuts] = args
    return deps.setAppGlobalShortcuts(shortcuts)
  })
}
