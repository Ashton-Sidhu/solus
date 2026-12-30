import { localApi } from '@solus/client-core/local-api'
import type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { DesktopUpdateRelease, DesktopUpdateState, DesktopUpdateStatus } from '@solus/contracts/desktop-update-types'

type UpdatesApi = Pick<
  NativeSolusAPI,
  'updateStatus' | 'checkForUpdate' | 'downloadUpdate' | 'restartToUpdate' | 'setUpdateAutoDownload' | 'onUpdateStatusChange'
>

export type UpdatePrompt = 'download' | 'restart'

const DISMISSED_VERSION = 'solus.dismissedAppImageVersion'
type ManualOutcome = 'up-to-date' | 'error' | 'manual-available'

const IDLE: DesktopUpdateState = { kind: 'idle' }

export class UpdatesStore {
  status = $state<DesktopUpdateStatus | null>(null)
  private readonly api: Partial<UpdatesApi>
  private hasStarted = false
  private promptedDownloadVersion = $state<string | null>(null)
  private promptedRestartVersion = $state<string | null>(null)
  private manualCheckPending = false
  private manualOutcome = $state<ManualOutcome | null>(null)
  private dismissedVersion = $state<string | null>(null)

  constructor(api: Partial<UpdatesApi> = localApi) {
    this.api = api
  }

  // Read on each use: this module can load before the desktop bridge is installed.
  get isAvailable(): boolean {
    return this.api.updateStatus !== undefined
  }

  start(): void {
    if (this.hasStarted || !this.isAvailable) return
    this.hasStarted = true
    try {
      this.dismissedVersion = globalThis.localStorage?.getItem(DISMISSED_VERSION) ?? null
    } catch {}
    globalThis.addEventListener?.('storage', (event) => {
      if (event.key === DISMISSED_VERSION) this.dismissedVersion = event.newValue
    })
    this.api.onUpdateStatusChange?.((status) => {
      this.status = status
      if (!this.manualCheckPending) return
      const kind = status.state.kind
      if (kind === 'idle' || kind === 'checking') return
      this.manualCheckPending = false
      this.manualOutcome = kind === 'up-to-date' || kind === 'error' || kind === 'manual-available' ? kind : null
    })
    void this.api.updateStatus?.().then((status) => {
      this.status ??= status
    })
  }

  get state(): DesktopUpdateState {
    return this.status?.state ?? IDLE
  }

  get currentVersion(): string | null {
    return this.status?.currentVersion ?? null
  }

  get supportsAutomaticUpdates(): boolean {
    return this.isAvailable && !!this.status && !this.status.extractedAppImage && this.state.kind !== 'manual'
  }

  get autoDownload(): boolean {
    return this.status?.autoDownload ?? true
  }

  get release(): DesktopUpdateRelease | null {
    const state = this.state
    return 'release' in state ? state.release : null
  }

  get isReady(): boolean {
    return this.state.kind === 'ready'
  }

  get manualNoticeVersion(): string | null {
    const state = this.state
    return state.kind === 'manual-available' && state.release.version !== this.dismissedVersion ? state.release.version : null
  }

  dismissManualNotice(): void {
    const version = this.manualNoticeVersion
    if (!version) return
    this.dismissedVersion = version
    try {
      globalThis.localStorage?.setItem(DISMISSED_VERSION, version)
    } catch {}
  }

  get pendingPrompt(): UpdatePrompt | null {
    const state = this.state
    if (state.kind === 'available' && !this.autoDownload && state.release.version !== this.promptedDownloadVersion) {
      return 'download'
    }
    if (state.kind === 'ready' && state.release.version !== this.promptedRestartVersion) return 'restart'
    return null
  }

  markPromptShown(prompt: UpdatePrompt): void {
    const version = this.release?.version ?? null
    if (prompt === 'download') this.promptedDownloadVersion = version
    else this.promptedRestartVersion = version
  }

  get manualCheckOutcome(): ManualOutcome | null {
    return this.manualOutcome
  }

  markManualCheckReported(): void {
    this.manualOutcome = null
  }

  async check(): Promise<void> {
    if (this.state.kind === 'ready' || this.state.kind === 'downloading' || this.state.kind === 'managed') return
    this.manualOutcome = null
    this.manualCheckPending = this.state.kind !== 'available' && this.state.kind !== 'manual'
    try {
      await this.api.checkForUpdate?.()
    } finally {
      if (this.state.kind === 'manual-available') this.manualCheckPending = false
    }
  }

  async download(): Promise<void> {
    await this.api.downloadUpdate?.()
  }

  restart(): void {
    this.api.restartToUpdate?.()
  }

  async setAutoDownload(enabled: boolean): Promise<void> {
    await this.api.setUpdateAutoDownload?.(enabled)
  }
}

export const updatesStore = new UpdatesStore()
