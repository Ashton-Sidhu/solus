import { subscribeAllHosts } from '@solus/client-core/host-events'
import type { DeviceShell } from '../../components/devices/lib/device-entry'

export function followDeviceRequests(shell: DeviceShell): () => void {
  const loadStore = () => import('./devices.store.svelte')
  const unsubscribers = [
    subscribeAllHosts('device.surfaceRequested', (serverId, payload) => {
      void import('../../components/devices/lib/device-entry').then(({ revealDeviceSurface }) => revealDeviceSurface(shell, serverId, payload))
    }),
    subscribeAllHosts('device.stateChanged', () => void loadStore()),
  ]
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe()
  }
}
