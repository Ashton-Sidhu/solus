import { serverConnections } from './server-connections'


const HEARTBEAT_MS = 10_000

let started = false

export function startActivityLeaseHeartbeat(): void {
  if (started || !('window' in globalThis)) return
  started = true

  const beat = () => {
    const foreground = !('document' in globalThis) || document.visibilityState === 'visible'
    for (const serverId of serverConnections.serverIds()) {
      void serverConnections.apiFor(serverId).activityLease(foreground).catch(() => {})
    }
  }

  setInterval(beat, HEARTBEAT_MS)
  beat()
}
