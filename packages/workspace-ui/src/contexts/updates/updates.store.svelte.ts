import { localApi } from '@solus/client-core/local-api'
import type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { DesktopUpdateRelease, DesktopUpdateState, DesktopUpdateStatus } from '@solus/contracts/desktop-update-types'

type UpdatesApi = Pick<
  NativeSolusAPI,
  'updateStatus' | 'checkForUpdate' | 'downloadUpdate' | 'restartToUpdate' | 'setUpdateAutoDownload' | 'onUpdateStatusChange'
>

export type UpdatePrompt = 'download' | 'restart'

const IDLE: DesktopUpdateState = { kind: 'idle' }

export class UpdatesStore {
  status = $state<DesktopUpdateStatus | null>(null)
  readonly isAvailable: boolean
  private readonly api: Partial<UpdatesApi>
  private hasStarted = false
  private promptedDownloadVersion = $state<string | null>(null)
  private promptedRestartVersion = $state<string | null>(null)
  private manualCheckPending = false
  private manualOutcome = $state<'up-to-date' | 'error' | null>(null)

  constructor(api: Partial<UpdatesApi> = localApi) {
    this.api = api
    this.isAvailable = api.updateStatus !== undefined
  }

  start(): void {
    if (this.hasStarted || !this.isAvailable) return
    this.hasStarted = true
    this.api.onUpdateStatusChange?.((status) => {
      this.status = status
      if (!this.manualCheckPending) return
      const kind = status.state.kind
      if (kind === 'idle' || kind === 'checking') return
      this.manualCheckPending = false
      this.manualOutcome = kind === 'up-to-date' || kind === 'error' ? kind : null
    })
    void this.api.updateStatus?.().then((status) => {
      this.status = status
    })
  }

  get state(): DesktopUpdateState {
    return this.status?.state ?? IDLE
  }

  get currentVersion(): string | null {
    return this.status?.currentVersion ?? null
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

  get manualCheckOutcome(): 'up-to-date' | 'error' | null {
    return this.manualOutcome
  }

  markManualCheckReported(): void {
    this.manualOutcome = null
  }

  async check(): Promise<void> {
    if (this.state.kind === 'ready' || this.state.kind === 'downloading' || this.state.kind === 'managed') return
    this.manualOutcome = null
    this.manualCheckPending = this.state.kind !== 'available' && this.state.kind !== 'manual'
    await this.api.checkForUpdate?.()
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
