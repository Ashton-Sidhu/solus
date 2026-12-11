import { uplinkRequests, type UplinkRequests } from '@solus/client-core/uplink-session'
import type { AccountSession } from './account-session'

const COMPUTE_TIMEOUT_MS = 60_000

export function desktopUplinkRequests(session: AccountSession): UplinkRequests {
  const requests = uplinkRequests(session.cloud(COMPUTE_TIMEOUT_MS), () => session.cloudOrigin)
  return {
    ...requests,
    async listDirectory() {
      const startup = session.takeStartupDirectory()
      return startup ? { directoryUrl: session.cloudOrigin, ...startup } : requests.listDirectory()
    },
    readAccount: async () => session.takeStartupAccount() ?? requests.readAccount(),
  }
}
