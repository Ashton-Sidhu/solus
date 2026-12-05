import type { SolusServer } from '../server'
import type { AppGlobalShortcuts, SetAppGlobalShortcutsResult } from '@solus/contracts/types'

export interface WindowDeps {
  isAppVisible(): boolean
  getAppGlobalShortcuts(): AppGlobalShortcuts
  setAppGlobalShortcuts(shortcuts: AppGlobalShortcuts): SetAppGlobalShortcutsResult
  restartApp(): void
}

export function registerWindowHandlers(server: SolusServer, deps: WindowDeps): void {
  server.register('isVisible', () => {
    return deps.isAppVisible()
  })

  server.register('getAppGlobalShortcuts', () => {
    return deps.getAppGlobalShortcuts()
  })

  server.register('setAppGlobalShortcuts', (args) => {
    const [shortcuts] = args
    return deps.setAppGlobalShortcuts(shortcuts)
  })

  server.register('restartApp', () => {
    deps.restartApp()
  })
}
