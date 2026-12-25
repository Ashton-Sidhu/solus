import { SvelteMap } from 'svelte/reactivity'
import { localApi } from '@solus/client-core/local-api'
import { appMonogram, appTileHue } from '@solus/client-core/app-tile'
import type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { AppSummary } from '@solus/contracts/apps'
import {
  appShortcutIconKey,
  isSameAppShortcutTarget,
  type AppShortcutRemoval,
  type AppShortcutTarget,
  type AppShortcutView,
} from '@solus/contracts/app-shortcuts'
import { appIconsStore, type AppIconsStore } from './app-icons.store.svelte'
import { appShortcutIconPng, type AppShortcutIconSource } from './app-shortcut-icon'

type AppShortcutsApi = Pick<NativeSolusAPI, 'appShortcuts' | 'addAppShortcut' | 'removeAppShortcut' | 'openAppWindow' | 'onAppShortcutsChanged' | 'forgetApp'>
type ShortcutApp = Pick<AppSummary, 'id' | 'name' | 'colorHue' | 'iconHash'>

function iconKeyOf(app: ShortcutApp, iconHash: string | null = app.iconHash): string {
  return appShortcutIconKey({ iconHash, monogram: appMonogram(app.name), hue: appTileHue(app) })
}

export type AppShortcutChange = 'adding' | 'removing' | 'updating'

export interface AppShortcutsRemoval {
  removed: AppShortcutView[]
  kept: Array<{ shortcut: AppShortcutView; launcherPath: string }>
  failed: Array<{ shortcut: AppShortcutView; message: string }>
}

function shortcutKey(target: AppShortcutTarget): string {
  return `${target.host}\n${target.appId}`
}

export class AppShortcutsStore {
  private shortcuts = $state<AppShortcutView[]>([])
  private readError = $state<string | null>(null)
  private firstRead: Promise<void> | null = null
  private isFollowingChanges = false
  private readonly changes = new SvelteMap<string, AppShortcutChange>()

  constructor(
    private readonly api: Partial<AppShortcutsApi> = localApi,
    private readonly drawIcon: (source: AppShortcutIconSource) => Promise<ArrayBuffer> = appShortcutIconPng,
    private readonly icons: Pick<AppIconsStore, 'svgFor'> = appIconsStore,
  ) {}

  // Read on each use: this module can load before the desktop bridge is installed.
  get isAvailable(): boolean {
    return this.api.appShortcuts !== undefined
  }

  start(): void {
    if (!this.isAvailable || this.isFollowingChanges) return
    this.isFollowingChanges = true
    this.api.onAppShortcutsChanged?.(() => void this.reload().catch(() => {}))
    void this.loaded()
  }

  loaded(): Promise<void> {
    if (!this.isAvailable) return Promise.resolve()
    this.firstRead ??= this.reload().catch(() => {})
    return this.firstRead
  }

  private async reload(): Promise<void> {
    try {
      this.shortcuts = (await this.api.appShortcuts?.()) ?? []
      this.readError = null
    } catch (error) {
      this.readError = error instanceof Error ? error.message : String(error)
      throw error
    }
  }

  async checkAgain(): Promise<void> {
    await this.reload().catch(() => {})
  }

  get listError(): string | null {
    return this.readError
  }

  get list(): readonly AppShortcutView[] {
    return this.shortcuts
  }

  ofHost(host: string): AppShortcutView[] {
    return this.shortcuts.filter((shortcut) => shortcut.host === host)
  }

  has(target: AppShortcutTarget): boolean {
    return this.shortcuts.some((shortcut) => isSameAppShortcutTarget(shortcut, target))
  }

  changeFor(target: AppShortcutTarget): AppShortcutChange | null {
    return this.changes.get(shortcutKey(target)) ?? null
  }

  private async change<Result>(target: AppShortcutTarget, change: AppShortcutChange, action: () => Promise<Result>): Promise<Result | null> {
    const key = shortcutKey(target)
    if (this.changes.has(key)) return null
    this.changes.set(key, change)
    try {
      return await action()
    } finally {
      this.changes.delete(key)
    }
  }

  private async write(target: AppShortcutTarget, serverId: string, app: ShortcutApp): Promise<void> {
    const svg = await this.icons.svgFor(serverId, app)
    const iconPng = await this.drawIcon({ monogram: appMonogram(app.name), hue: appTileHue(app), svg })
    await this.api.addAppShortcut?.({ ...target, name: app.name, iconPng, iconKey: iconKeyOf(app, svg === null ? null : app.iconHash) })
    await this.reload()
  }

  async add(target: AppShortcutTarget, serverId: string, app: ShortcutApp): Promise<void> {
    await this.change(target, 'adding', () => this.write(target, serverId, app))
  }

  async remove(target: AppShortcutTarget): Promise<AppShortcutRemoval | null> {
    return this.change(target, 'removing', async () => {
      const removal = (await this.api.removeAppShortcut?.(target)) ?? { launcher: 'removed' as const }
      await this.reload()
      return removal
    })
  }

  async removeMany(shortcuts: readonly AppShortcutView[]): Promise<AppShortcutsRemoval> {
    const result: AppShortcutsRemoval = { removed: [], kept: [], failed: [] }
    for (const shortcut of shortcuts) {
      const key = shortcutKey(shortcut)
      if (this.changes.has(key)) {
        result.failed.push({ shortcut, message: 'Another change of this shortcut runs now.' })
        continue
      }
      this.changes.set(key, 'removing')
      try {
        const removal = (await this.api.removeAppShortcut?.(shortcut)) ?? { launcher: 'removed' as const }
        result.removed.push(shortcut)
        if (removal.launcher === 'kept') result.kept.push({ shortcut, launcherPath: removal.launcherPath })
      } catch (error) {
        result.failed.push({ shortcut, message: error instanceof Error ? error.message : String(error) })
      } finally {
        this.changes.delete(key)
      }
    }
    await this.reload()
    return result
  }

  async follow(target: AppShortcutTarget, serverId: string, app: ShortcutApp): Promise<void> {
    const shortcut = this.shortcuts.find((candidate) => isSameAppShortcutTarget(candidate, target))
    if (!shortcut) return
    if (shortcut.name !== app.name || shortcut.iconKey !== iconKeyOf(app) || shortcut.isOutdated) {
      await this.change(target, 'updating', () => this.write(target, serverId, app))
    }
  }

  async forgetApp(target: AppShortcutTarget): Promise<void> {
    if (!this.isAvailable) return
    await this.api.forgetApp?.(target)
    await this.reload()
  }

  async openWindow(target: AppShortcutTarget, name: string): Promise<void> {
    await this.api.openAppWindow?.({ ...target, name })
  }
}

export const appShortcutsStore = new AppShortcutsStore()
