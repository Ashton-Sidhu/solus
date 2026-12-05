import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { z } from 'zod'
import { hostRegistrationSchema, hostTunnelSchema, uplinkDesiredStateSchema, type HostRegistration, type HostTunnel } from '@solus/contracts/uplink'


export type LinkReach = 'direct' | 'tunnel'

const registrationRecordSchema = z.object({ version: z.literal(1), registration: hostRegistrationSchema })
const linkRecordSchema = z.object({
  version: z.literal(2),
  hostId: z.string().min(1),
  desired: uplinkDesiredStateSchema,
  tunnel: hostTunnelSchema,
  reach: z.enum(['tunnel', 'direct']).optional(),
})

export interface CloudMachineRecord {
  registration: HostRegistration & { organizationId: string }
  tunnel: HostTunnel | null
  reach: LinkReach
}

function readRecord<Schema extends z.ZodType>(file: string, schema: Schema): z.infer<Schema> | null {
  if (!existsSync(file)) return null
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function readCloudMachineRecord(dataDir: string): CloudMachineRecord | null {
  const registration = readRecord(join(dataDir, 'host-registration.json'), registrationRecordSchema)?.registration
  const organizationId = registration?.organizationId
  if (!registration || !organizationId) return null
  const link = readRecord(join(dataDir, 'host-link.json'), linkRecordSchema)
  const isCurrentLink = link?.desired === 'linked' && link.hostId === registration.hostId
  return { registration: { ...registration, organizationId }, tunnel: isCurrentLink ? link.tunnel : null, reach: link?.reach ?? 'tunnel' }
}

export function describeReach(tunnel: HostTunnel, reach: LinkReach, hasManagedCompute = false): string {
  if (reach === 'tunnel') return `Tunnel: ${tunnel.hostname}`
  return `Address: https://${tunnel.hostname}${hasManagedCompute ? '' : ` (it must forward to port ${tunnel.proxiedPort} on this machine)`}`
}

export function parseMachineAddress(value: string): string {
  const example = 'Give the HTTPS address of this machine, for example `--address https://machine.example.com`.'
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error(`\`--address ${value}\` is not an address. ${example}`)
  }
  const isLoopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) {
    throw new Error(`The machine address must use HTTPS. ${example}`)
  }
  if (url.username || url.password) throw new Error(`The machine address must not contain a user name or a password. ${example}`)
  if (url.pathname !== '/' || url.search || url.hash) throw new Error(`The machine address must not contain a path or a query. ${example}`)
  return url.origin
}
