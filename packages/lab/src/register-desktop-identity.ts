import { readFileSync, realpathSync } from 'node:fs'
import { PERSONAL_TICKET_PREFIX } from '@solus/contracts/uplink'
import { z } from 'zod'
import { HostRegistrar } from '@solus/server/host/host-registration'
import { hostOperatingSystem } from '@solus/server/platform/host-operating-system'

if (!process.env.SOLUS_DATA_DIR || realpathSync(process.env.SOLUS_DATA_DIR) !== realpathSync(process.cwd())) {
  throw new Error('Run in the isolated Lab host data directory')
}
const request = z.object({ ticket: z.string().startsWith(PERSONAL_TICKET_PREFIX), directoryUrl: z.url() }).parse(JSON.parse(readFileSync(0, 'utf8')))
const registrar = new HostRegistrar({
  hostLabel: () => 'Lab desktop',
  os: hostOperatingSystem,
  owner: () => null,
  isDesktopApp: () => true,
})
await registrar.register(request)
