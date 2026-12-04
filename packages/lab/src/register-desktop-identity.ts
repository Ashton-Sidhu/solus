import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { PERSONAL_TICKET_PREFIX } from '@solus/contracts/uplink'
import { z } from 'zod'
import { HostRegistrar } from '@solus/server/host/host-registration'
import { hostOperatingSystem } from '@solus/server/platform/host-operating-system'

// Only the Lab starts this process, with the isolated host stopped.
if (!process.env.SOLUS_DATA_DIR || realpathSync(process.env.SOLUS_DATA_DIR) !== realpathSync(process.cwd())) {
  throw new Error('Run in the isolated Lab host data directory')
}
const request = z.object({ ticket: z.string().startsWith(PERSONAL_TICKET_PREFIX), directoryUrl: z.url() }).parse(JSON.parse(readFileSync(0, 'utf8')))
// Keep the installation id across re-registration. A first boot starts with fresh fixture keys.
const keysFile = 'server-keys.json'
if (!existsSync(keysFile)) {
  writeFileSync(keysFile, JSON.stringify({
    installationId: randomBytes(16).toString('hex'),
    signingKey: randomBytes(32).toString('hex'),
  }), { flag: 'wx', mode: 0o600 })
}
const { installationId } = z.object({ installationId: z.string().min(1) }).parse(JSON.parse(readFileSync(keysFile, 'utf8')))
const registrar = new HostRegistrar({
  installationId: () => installationId,
  hostLabel: () => 'Lab desktop',
  os: hostOperatingSystem,
  owner: () => null,
  isDesktopApp: () => true,
})
await registrar.register(request)
