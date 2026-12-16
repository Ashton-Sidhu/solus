import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { desktopUpdateMode } from './update-mode'
import { app, autoUpdater as nativeUpdater, ipcMain, powerMonitor, shell } from 'electron'
import { z } from 'zod'
import type { DesktopUpdateStatus } from '@solus/contracts/desktop-update-types'
import type { HostPolicies } from '@solus/contracts/host-policies'
import { createLogger } from '@solus/server/logger'
import { reduceUpdateState, releaseFromUpdateInfo, type UpdateEvent } from './update-status'
import { updatePolicyOf, type UpdatePolicy } from './update-policy'

const log = createLogger('main', 'updates/ipc.ts')
const requireCjs = createRequire(import.meta.url)

export const UPDATE_CHANNELS = {
  status: 'solus:update-status',
  check: 'solus:update-check',
  download: 'solus:update-download',
  restart: 'solus:update-restart',
  setAutoDownload: 'solus:update-set-auto-download',
  statusChanged: 'solus:update-status-changed',
} as const

import { FIRST_CHECK_DELAY_MS, CHECK_INTERVAL_MS } from '@solus/contracts/update-cadence'

const RESUME_CHECK_DELAY_MS = 15_000
const CHECK_RETRY_DELAY_MS = 120_000

const settingsSchema = z.object({ autoDownload: z.boolean() })
type UpdateSettings = z.infer<typeof settingsSchema>
const DEFAULT_SETTINGS: UpdateSettings = { autoDownload: true }

function settingsPath(): string {
  return join(app.getPath('userData'), 'updates.json')
}

function loadSettings(): UpdateSettings {
  try {
    const parsed = settingsSchema.safeParse(JSON.parse(readFileSync(settingsPath(), 'utf-8')))
    if (parsed.success) return parsed.data
  } catch {}
  return DEFAULT_SETTINGS
}

function saveSettings(settings: UpdateSettings): void {
  try {
    writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), { mode: 0o600 })
  } catch (err) {
    log.error('update_settings_save_failed', { error: err instanceof Error ? err.message : String(err) })
  }
}

type AutoUpdater = typeof import('electron-updater').autoUpdater

async function checkExtractedAppImage(feedUrl: string | null): Promise<UpdateEvent> {
  const { AppImageUpdater }: typeof import('electron-updater') = requireCjs('electron-updater')
  class ReleaseCheck extends AppImageUpdater {
    override isUpdaterActive(): boolean {
      return app.isPackaged
    }
  }

  const checker = new ReleaseCheck(feedUrl ? { provider: 'generic', url: feedUrl } : null)
  checker.autoDownload = false
  checker.autoInstallOnAppQuit = false
  checker.logger = null
  const result = await checker.checkForUpdates()
  if (!result) throw new Error('The Linux update check did not run.')
  const info = result.updateInfo
  const hasInstaller = /^\d+\.\d+\.\d+$/.test(info.version) && info.files.some((file) => file.url === `Solus-${info.version}-x86_64.AppImage`)
  if (!result.isUpdateAvailable || !hasInstaller) {
    return { type: 'not-available', at: Date.now() }
  }
  return { type: 'manual-available', release: releaseFromUpdateInfo(info) }
}

export interface UpdateIpc {
  restartToUpdate(): void
}

interface UpdateIpcDeps {
  broadcast(channel: string, status: DesktopUpdateStatus): void
  onBeforeQuitAndInstall(): void
  onStatusChange?(status: DesktopUpdateStatus): void
  policy: {
    current(): HostPolicies
    onChanged(listener: () => void): () => void
  }
}

export function registerUpdateIpc(deps: UpdateIpcDeps): UpdateIpc {
  const mode = desktopUpdateMode(process.platform, app.isPackaged, process.env.APPIMAGE)
  const openDownloads = () => shell.openExternal('https://github.com/Ashton-Sidhu/solus/releases/latest')
  const unmanagedState = (): DesktopUpdateStatus['state'] => (mode === 'manual' ? { kind: 'manual' } : { kind: 'idle' })
  let policy: UpdatePolicy = updatePolicyOf(deps.policy.current())
  let status: DesktopUpdateStatus = {
    currentVersion: app.getVersion(),
    extractedAppImage: mode === 'extracted',
    autoDownload: mode === 'automatic' && loadSettings().autoDownload,
    state: policy.managedMessage ? { kind: 'managed', message: policy.managedMessage } : unmanagedState(),
  }
  let updater: AutoUpdater | null = null
  let checkedFeed = policy.feedUrl
  let downloadedFile: string | null = null
  let restarting = false
  let pendingCheck: Promise<void> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  const publish = (next: DesktopUpdateStatus): void => {
    status = next
    deps.broadcast(UPDATE_CHANNELS.statusChanged, status)
    deps.onStatusChange?.(status)
  }
  const apply = (event: UpdateEvent): void => {
    if (updater && checkedFeed !== policy.feedUrl) return
    const state = reduceUpdateState(status.state, event)
    if (state === status.state) return
    log.info('update_state_changed', { from: status.state.kind, to: state.kind })
    publish({ ...status, state })
  }

  const loadUpdater = (): AutoUpdater | null => {
    if (updater) return updater
    if (mode !== 'automatic') return null
    try {
      const { autoUpdater }: typeof import('electron-updater') = requireCjs('electron-updater')
      autoUpdater.logger = {
        info: (msg: string) => log.info('electron_updater_log', { message: msg }),
        warn: (msg: string) => log.warn('electron_updater_log', { message: msg }),
        error: (msg: string) => log.error('electron_updater_log', { message: msg }),
        debug: (msg: string) => log.debug('electron_updater_log', { message: msg }),
      }
      autoUpdater.autoDownload = false
      autoUpdater.autoInstallOnAppQuit = false
      if (policy.feedUrl) autoUpdater.setFeedURL({ provider: 'generic', url: policy.feedUrl })
      autoUpdater.on('checking-for-update', () => {
        checkedFeed = policy.feedUrl
        apply({ type: 'checking' })
      })
      autoUpdater.on('update-not-available', () => apply({ type: 'not-available', at: Date.now() }))
      autoUpdater.on('update-available', (info) => {
        apply({ type: 'available', release: releaseFromUpdateInfo(info) })
      })
      autoUpdater.on('download-progress', (progress) => apply({ type: 'progress', percent: progress.percent }))
      autoUpdater.on('update-downloaded', (info) => {
        if (status.state.kind !== 'downloading' || info.version !== status.state.release.version) return
        downloadedFile = info.downloadedFile
        apply({ type: 'downloaded', release: releaseFromUpdateInfo(info) })
      })
      updater = autoUpdater
      return updater
    } catch (err) {
      log.error('auto_updater_load_failed', { error: err instanceof Error ? err.message : String(err) })
      apply({ type: 'error', message: 'The updater could not be loaded.' })
      return null
    }
  }

  const managed = (): boolean => {
    if (!policy.managedMessage) return false
    if (status.state.kind !== 'managed' || status.state.message !== policy.managedMessage) {
      publish({ ...status, state: { kind: 'managed', message: policy.managedMessage } })
    }
    return true
  }

  deps.policy.onChanged(() => {
    const previousFeedUrl = policy.feedUrl
    const next = updatePolicyOf(deps.policy.current())
    if (next.managedMessage === policy.managedMessage && next.feedUrl === previousFeedUrl) return
    policy = next
    log.info('update_policy_changed', { managed: !!policy.managedMessage, customFeed: !!policy.feedUrl })
    if (mode === 'extracted') {
      clearTimeout(retryTimer)
      pendingCheck = null
      if (!managed()) {
        publish({ ...status, state: unmanagedState() })
        void check()
      }
      return
    }
    if (updater) {
      if (policy.feedUrl && policy.feedUrl !== previousFeedUrl) updater.setFeedURL({ provider: 'generic', url: policy.feedUrl })
      else if (!policy.feedUrl && previousFeedUrl) updater.updateConfigPath = null
    }
    if (managed()) return
    if (status.state.kind === 'managed' || policy.feedUrl !== previousFeedUrl) publish({ ...status, state: unmanagedState() })
  })

  const downloadRelease = async (instance: AutoUpdater): Promise<void> => {
    if (managed() || status.state.kind !== 'available') return
    apply({ type: 'download-started' })
    try {
      await instance.downloadUpdate()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn('update_download_failed', { error: message })
      apply({ type: 'error', message })
    }
  }

  const check = async (retry = true): Promise<void> => {
    if (managed()) return
    if (mode === 'manual') { await openDownloads(); return }
    if (pendingCheck) return pendingCheck
    if (status.state.kind === 'ready' || status.state.kind === 'downloading') {
      log.info('update_check_skipped', { state: status.state.kind })
      return
    }
    clearTimeout(retryTimer)
    const checkedPolicy = policy
    const stale = () => mode === 'extracted' && checkedPolicy !== policy
    const run = async (): Promise<void> => {
      if (mode === 'extracted') {
        apply({ type: 'checking' })
        const event = await checkExtractedAppImage(policy.feedUrl)
        if (!stale()) apply(event)
        return
      }
      const instance = loadUpdater()
      if (!instance) {
        if (!app.isPackaged) apply({ type: 'error', message: 'Updates run only in the packaged app.' })
        return
      }
      const result = await instance.checkForUpdates()
      if (result?.isUpdateAvailable && status.autoDownload) void downloadRelease(instance)
    }
    pendingCheck = run().catch((err) => {
      if (stale()) return
      const message = mode === 'extracted' ? 'Could not check for a Linux update.' : err instanceof Error ? err.message : String(err)
      log.warn('update_check_failed', { error: message })
      apply({ type: 'check-error', message })
      if (retry) retryTimer = setTimeout(() => void check(false), CHECK_RETRY_DELAY_MS)
    }).finally(() => { if (!stale()) pendingCheck = null })
    return pendingCheck
  }

  const download = async (): Promise<void> => {
    if (managed()) return
    if (mode === 'manual') { await openDownloads(); return }
    if (mode === 'extracted') {
      if (status.state.kind === 'manual-available') await shell.openExternal(policy.feedUrl ?? 'https://solus.sh/download/linux')
      return
    }
    await check()
    const instance = loadUpdater()
    if (instance) await downloadRelease(instance)
  }

  const restart = (): void => {
    if (managed()) return
    if (!updater || restarting || status.state.kind !== 'ready') return
    if (!downloadedFile || !existsSync(downloadedFile)) {
      const { release } = status.state
      publish({ ...status, state: { kind: 'available', release } })
      void downloadRelease(updater).then(() => {
        if (status.state.kind === 'ready' && status.state.release.version === release.version && downloadedFile && existsSync(downloadedFile)) restart()
      })
      return
    }
    log.info('update_restart_requested', { version: status.state.release.version })
    restarting = true
    const beforeQuit = () => {
      updater?.off('error', failed)
      deps.onBeforeQuitAndInstall()
      setTimeout(() => app.exit(0), 3000)
    }
    const failed = (error: Error) => {
      nativeUpdater.off('before-quit-for-update', beforeQuit)
      updater?.off('error', failed)
      restarting = false
      if (!managed() && status.state.kind === 'ready') {
        publish({ ...status, state: { kind: 'error', message: error.message, release: status.state.release } })
      }
    }
    nativeUpdater.once('before-quit-for-update', beforeQuit)
    updater.once('error', failed)
    try {
      updater.quitAndInstall(true, true)
    } catch (error) {
      failed(error instanceof Error ? error : new Error(String(error)))
    }
  }

  ipcMain.handle(UPDATE_CHANNELS.status, () => status)
  ipcMain.handle(UPDATE_CHANNELS.check, () => check())
  ipcMain.handle(UPDATE_CHANNELS.download, () => download())
  ipcMain.on(UPDATE_CHANNELS.restart, () => restart())
  ipcMain.handle(UPDATE_CHANNELS.setAutoDownload, (_event, raw) => {
    if (mode !== 'automatic') return
    const enabled = z.boolean().parse(raw)
    saveSettings({ autoDownload: enabled })
    publish({ ...status, autoDownload: enabled })
    if (enabled && status.state.kind === 'available') void download()
  })

  if (mode === 'automatic' || mode === 'extracted') {
    setTimeout(() => void check(), FIRST_CHECK_DELAY_MS)
    setInterval(() => void check(), CHECK_INTERVAL_MS)
    let resumeTimer: ReturnType<typeof setTimeout> | undefined
    powerMonitor.on('resume', () => {
      clearTimeout(resumeTimer)
      resumeTimer = setTimeout(() => void check(), RESUME_CHECK_DELAY_MS)
    })
  }
  return { restartToUpdate: restart }
}
