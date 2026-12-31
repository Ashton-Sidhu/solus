import type { HostAccountState, HostAddressSharing } from '@solus/contracts/host-account'
import type { ConnectionsServerInfo, RemoteAccessMode } from '@solus/contracts/host-api'
import type { HostPolicies } from '@solus/contracts/host-policies'
import { routeKindForUrl, type HostRoute } from '@solus/contracts/host-routes'
import type { Permission } from '@solus/contracts/permissions'
import { canShareAddress } from './host-address-sharing'
import { hostAvailabilityOf, type HostAvailability } from './host-availability'
import type { HostFact } from './host-facts'

export interface HostAccessValues {
  availability: HostAvailability
  addressSharing: boolean
  remoteAccess: RemoteAccessMode
  tailscaleHttps: boolean
  trustLocalNetwork: boolean
}

export type HostAccessSetting = keyof HostAccessValues

export interface HostAccessReading {
  hostId: string
  label: string
  isConnected: boolean
  info: HostFact<ConnectionsServerInfo>
  account: HostFact<HostAccountState>
  addressSharing: HostFact<HostAddressSharing>
  policies: HostPolicies | undefined
  route: HostRoute | null
  may(permission: Permission): boolean
}

export type HostAccessEntry<Value> = { hostId: string; label: string } & (
  | { state: 'reading' }
  | { state: 'fixed'; reason: string }
  | { state: 'open'; value: Value }
)

export interface HostChangeFailure {
  hostId: string
  label: string
  message: string
}

const NOT_PERMITTED = 'You do not have permission'
const LOCAL_ONLY = 'Local only'
const READING = { state: 'reading' } as const

export function hostRouteInUse(dialedUrl: string | null, routes: readonly HostRoute[]): HostRoute | null {
  if (!dialedUrl) return null
  return routes.find((route) => route.url === dialedUrl) ?? { kind: routeKindForUrl(dialedUrl), url: dialedUrl }
}

export function hostAccessRefusal({ isConnected, info }: HostAccessReading): string | null {
  if (!isConnected) return 'Not connected'
  if (info.state === 'error') return info.message
  return info.state === 'ready' && info.value.hostKind !== 'personal' ? 'Managed by Solus Cloud' : null
}

type Answer<Value> = { state: 'reading' } | { state: 'fixed'; reason: string } | { state: 'open'; value: Value }

export function hostAccessEntry<Setting extends HostAccessSetting>(reading: HostAccessReading, setting: Setting): HostAccessEntry<HostAccessValues[Setting]> {
  return { hostId: reading.hostId, label: reading.label, ...answerFor(reading, setting) }
}

function answerFor<Setting extends HostAccessSetting>(reading: HostAccessReading, setting: Setting): Answer<HostAccessValues[Setting]> {
  const refusal = hostAccessRefusal(reading)
  if (refusal) return fixed(refusal)
  return reading.info.state === 'ready' ? READ[setting](reading, reading.info.value) : READING
}

type Readers = { [Setting in HostAccessSetting]: (reading: HostAccessReading, info: ConnectionsServerInfo) => Answer<HostAccessValues[Setting]> }

const READ: Readers = {
  availability: ({ account, may }, info) => {
    if (!may('host.admin')) return fixed(NOT_PERMITTED)
    if (account.state === 'error') return fixed(account.message)
    return account.state === 'loading' ? READING : open(hostAvailabilityOf(account.value, info.remoteAccess))
  },
  addressSharing: ({ addressSharing, may }) => {
    if (!may('host.admin')) return fixed(NOT_PERMITTED)
    if (addressSharing.state === 'error') return fixed(addressSharing.message)
    if (addressSharing.state === 'loading') return READING
    const sharing = addressSharing.value
    if (sharing.answer === 'shared') return open(true)
    if (canShareAddress(sharing)) return open(false)
    return fixed(sharing.isRegistered ? 'Turn on Tailscale HTTPS first' : 'Sign in to Solus on that host first')
  },
  remoteAccess: ({ policies, may }, info) => {
    if (!may('host.local.reach')) return fixed(NOT_PERMITTED)
    const lock = policies?.hostSettingLock('remoteAccess', 'Remote access')
    if (lock) return fixed(lock.message)
    return info.remoteAccess === 'off' ? fixed(LOCAL_ONLY) : open(info.remoteAccess)
  },
  tailscaleHttps: ({ policies, may }, info) => {
    if (!may('host.local.reach')) return fixed(NOT_PERMITTED)
    if (info.tailscaleServe?.enabled) return open(true)
    const denial = policies?.capabilityDenial('remoteAccess', 'Tailscale HTTPS')
    return denial ? fixed(denial.message) : open(false)
  },
  trustLocalNetwork: ({ policies, may }, info) => {
    if (!may('host.local.reach')) return fixed(NOT_PERMITTED)
    const lock = policies?.hostSettingLock('trustLocalNetwork', 'Local network trust')
    if (lock) return fixed(lock.message)
    return info.remoteAccess === 'off' ? fixed(LOCAL_ONLY) : open(info.trustLocalNetwork)
  },
}

function fixed(reason: string) {
  return { state: 'fixed', reason } as const
}

function open<Value>(value: Value) {
  return { state: 'open', value } as const
}

export function hostsToChange<Value>(entries: readonly HostAccessEntry<Value>[], next: Value): HostAccessEntry<Value>[] {
  return entries.filter((entry) => entry.state === 'open' && entry.value !== next)
}

export async function changeOnHosts(
  hosts: readonly { hostId: string; label: string }[],
  change: (hostId: string) => Promise<void>,
): Promise<HostChangeFailure[]> {
  const results = await Promise.allSettled(hosts.map(async ({ hostId }) => change(hostId)))
  return results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return []
    const { hostId, label } = hosts[index]!
    return [{ hostId, label, message: result.reason instanceof Error ? result.reason.message : String(result.reason) }]
  })
}

export function namedHosts(labels: readonly string[]): string {
  if (labels.length > 3) return `${labels.length} hosts`
  return labels.length < 2 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`
}

export function valuesByHost<Value extends string | boolean>(entries: readonly HostAccessEntry<Value>[], describe: (value: Value) => string): string | null {
  const labels = new Map<Value, string[]>()
  for (const entry of entries) {
    if (entry.state !== 'open') continue
    labels.set(entry.value, [...(labels.get(entry.value) ?? []), entry.label])
  }
  if (labels.size < 2) return null
  return [...labels].map(([value, on]) => `${describe(value)} on ${namedHosts(on)}`).join(' · ')
}

export function unchangeableHosts(entries: readonly HostAccessEntry<unknown>[]): string[] {
  const labels = new Map<string, string[]>()
  for (const entry of entries) {
    if (entry.state === 'fixed') labels.set(entry.reason, [...(labels.get(entry.reason) ?? []), entry.label])
  }
  return [...labels].map(([reason, on]) => `Cannot change ${namedHosts(on)}: ${reason.replace(/\.$/, '')}.`)
}

export interface HostChangeQuestion {
  title: string
  description: string
  confirmLabel: string
}

export function hostChangeQuestion<Setting extends HostAccessSetting>(
  setting: Setting,
  next: HostAccessValues[Setting],
  readings: readonly HostAccessReading[],
): HostChangeQuestion | null {
  if (readings.length === 0) return null
  const cutOff = readings.filter((reading) => usesRouteRemovedBy(reading, setting, next)).map((reading) => reading.label)
  const lines: string[] = []
  if (setting === 'availability' && next === 'connected') lines.push('Their sessions sync to Solus Cloud, and your account settings and connections apply there.')
  if (setting === 'tailscaleHttps' && next === false) {
    const funnels = readings.filter(({ info }) => info.state === 'ready' && info.value.tailscaleServe?.funnel).map((reading) => reading.label)
    if (funnels.length > 0) lines.push(`Cloud apps that use the public address of ${namedHosts(funnels)} stop.`)
  }
  if (cutOff.length > 0) lines.push(`This device now reaches ${namedHosts(cutOff)} that way and can lose the connection.`)
  const names = namedHosts(readings.map((reading) => reading.label))
  if (setting === 'tailscaleHttps' && next === false) {
    return { title: `Turn off Tailscale HTTPS on ${names}?`, description: lines.join(' ') || 'Their secure tailnet addresses stop working.', confirmLabel: 'Turn off' }
  }
  if (lines.length === 0) return null
  if (setting === 'availability') {
    return next === 'connected'
      ? { title: `Connect ${names} to your account?`, description: lines.join(' '), confirmLabel: 'Connect' }
      : { title: `Disconnect ${names} from your account?`, description: lines.join(' '), confirmLabel: 'Disconnect' }
  }
  return { title: `Allow only private networks on ${names}?`, description: lines.join(' '), confirmLabel: 'Change' }
}

function usesRouteRemovedBy(reading: HostAccessReading, setting: HostAccessSetting, next: HostAccessValues[HostAccessSetting]): boolean {
  const { route, info } = reading
  if (!route || info.state !== 'ready') return false
  if (setting === 'availability') return next !== 'connected' && route.kind === 'tunnel'
  if (setting === 'remoteAccess') return next === 'private' && route.kind === 'public'
  const serveUrl = info.value.tailscaleServe?.url
  return setting === 'tailscaleHttps' && next === false && !!serveUrl && new URL(route.url).origin === new URL(serveUrl).origin
}
