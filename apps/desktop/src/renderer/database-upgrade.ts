import { BOOT_SPLASH_MARK, DATABASE_UPGRADE_MARKUP, DATABASE_UPGRADE_STYLE, showDatabaseUpgrade } from '@solus/contracts/database-upgrade-screen'
import type { LocalConnectionInfo, NativeSolusAPI } from '@solus/contracts/host-api'
import { BOOT_SPLASH_ID } from '@solus/workspace-ui/lib/boot-splash'

export async function getLocalConnection(nativeApi: NativeSolusAPI): Promise<LocalConnectionInfo | null> {
  const splash = document.getElementById(BOOT_SPLASH_ID)
  const mark = splash?.firstElementChild
  if (!splash || !mark) return nativeApi.getLocalConnection()
  let view: HTMLElement | null = null
  let stopped = false
  async function refresh(): Promise<void> {
    const progress = await nativeApi.databaseUpgradeProgress().catch(() => null)
    if (stopped || !splash?.isConnected) return
    if (progress) {
      if (!view) {
        view = document.createElement('div')
        view.className = 'solus-upgrade'
        view.innerHTML = `<style>${DATABASE_UPGRADE_STYLE}</style>${BOOT_SPLASH_MARK}${DATABASE_UPGRADE_MARKUP}`
        mark!.replaceWith(view)
      }
      showDatabaseUpgrade(view, progress)
    } else if (view) {
      view.replaceWith(mark!)
      view = null
    }
    timer = window.setTimeout(refresh, 1000)
  }
  let timer = window.setTimeout(refresh, 500)
  try {
    return await nativeApi.getLocalConnection()
  } finally {
    stopped = true
    window.clearTimeout(timer)
    if (splash.isConnected) splash.replaceChildren(mark)
  }
}
