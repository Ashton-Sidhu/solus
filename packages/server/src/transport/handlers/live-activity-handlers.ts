import { liveActivityRegistrationSchema } from '@solus/contracts/live-activity'
import { liveActivityPushTokenSchema } from '@solus/contracts/uplink'
import type { LiveActivityRelay } from '../../host/live-activity-relay'
import type { SolusServer } from '../server'

export function registerLiveActivityHandlers(server: SolusServer, relay: LiveActivityRelay): void {
  server.register('liveActivityRegister', (args) => {
    relay.register(liveActivityRegistrationSchema.parse(args[0]))
  })

  server.register('liveActivityUnregister', (args) => {
    relay.unregister(liveActivityPushTokenSchema.parse(args[0]))
  })
}
