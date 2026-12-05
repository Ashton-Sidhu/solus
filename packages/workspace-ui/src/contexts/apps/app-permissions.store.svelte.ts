import { localApi } from '@solus/client-core/local-api'
import type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { AppPermissionChange, AppPermissionsView } from '@solus/contracts/app-desktop'

type AppPermissionsApi = Pick<NativeSolusAPI, 'appPermissions' | 'setAppPermission' | 'onAppPermissionsChanged'>

export class AppPermissionsStore {
  apps = $state<AppPermissionsView[]>([])
  readonly isAvailable: boolean
  private hasStarted = false
  private reads = 0

  constructor(private readonly api: Partial<AppPermissionsApi> = localApi) {
    this.isAvailable = api.appPermissions !== undefined
  }

  start(): void {
    if (this.hasStarted || !this.isAvailable) return
    this.hasStarted = true
    this.api.onAppPermissionsChanged?.(() => void this.reload())
    void this.reload()
  }

  private async reload(): Promise<void> {
    const read = ++this.reads
    const apps = (await this.api.appPermissions?.()) ?? []
    if (read === this.reads) this.apps = apps
  }

  async change(change: AppPermissionChange): Promise<void> {
    await this.api.setAppPermission?.(change)
    await this.reload()
  }
}

export const appPermissionsStore = new AppPermissionsStore()
