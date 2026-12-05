import { localApi } from '@solus/client-core/local-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { toasts } from '../../lib/toasts'

class LocalHostStore {
  isSwitching = $state(false)

  get canSwitch(): boolean {
    return !!localApi.setLocalHostEnabled
  }

  get isOff(): boolean {
    return serverConnections.isLocalHostOff()
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (this.isSwitching) return
    this.isSwitching = true
    try {
      await localApi.setLocalHostEnabled(enabled)
    } catch {
      this.isSwitching = false
      toasts.error(`Could not turn ${enabled ? 'on' : 'off'} the local host`)
    }
  }
}

export const localHostStore = new LocalHostStore()
