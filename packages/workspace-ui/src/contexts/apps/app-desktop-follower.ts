import type { AppSummary, AppsChangedEvent } from '@solus/contracts/apps'
import { isSameAppShortcutTarget, type AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import type { AppShortcutsStore } from './app-shortcuts.store.svelte'

export interface AppDesktopFollowerDeps {
  shortcuts: Pick<AppShortcutsStore, 'isAvailable' | 'loaded' | 'list' | 'follow' | 'forgetApp'>
  answeredApps(): Promise<readonly AppShortcutTarget[]>
  hostKeyOf(serverId: string): string
  readyHosts(): readonly string[]
  appList(serverId: string): Promise<readonly AppSummary[]>
  onAppsChanged(listener: (serverId: string, event: AppsChangedEvent) => void): () => void
  onHostReady(listener: (serverId: string) => void): () => void
}

export class AppDesktopFollower {
  constructor(private readonly deps: AppDesktopFollowerDeps) {}

  start(): () => void {
    if (!this.deps.shortcuts.isAvailable) return () => {}
    const stopChanges = this.deps.onAppsChanged((serverId, event) => void this.changed(serverId, event).catch(() => {}))
    const stopReady = this.deps.onHostReady((serverId) => void this.reconcile(serverId).catch(() => {}))
    for (const serverId of this.deps.readyHosts()) void this.reconcile(serverId).catch(() => {})
    return () => {
      stopChanges()
      stopReady()
    }
  }

  private async changed(serverId: string, event: AppsChangedEvent): Promise<void> {
    const host = this.deps.hostKeyOf(serverId)
    if (event.kind === 'deleted') {
      await this.deps.shortcuts.forgetApp({ host, appId: event.appId })
      return
    }
    await this.deps.shortcuts.loaded()
    const target = { host, appId: event.app.id }
    if (this.deps.shortcuts.list.some((shortcut) => isSameAppShortcutTarget(shortcut, target))) await this.deps.shortcuts.follow(target, serverId, event.app)
  }

  async reconcile(serverId: string): Promise<void> {
    const host = this.deps.hostKeyOf(serverId)
    await this.deps.shortcuts.loaded()
    const shortcuts = this.deps.shortcuts.list.filter((shortcut) => shortcut.host === host)
    const answered = (await this.deps.answeredApps()).filter((target) => target.host === host)
    if (shortcuts.length === 0 && answered.length === 0) return
    const apps = new Map((await this.deps.appList(serverId)).map((app) => [app.id, app]))
    const known = new Set<string>()
    for (const target of [...shortcuts, ...answered]) {
      if (known.has(target.appId)) continue
      known.add(target.appId)
      const app = apps.get(target.appId)
      if (!app) await this.deps.shortcuts.forgetApp({ host, appId: target.appId })
      else if (shortcuts.some((shortcut) => shortcut.appId === target.appId)) await this.deps.shortcuts.follow({ host, appId: target.appId }, serverId, app)
    }
  }
}
