import { readHostHealth } from '@solus/client-core/host-http'
import { urlHost } from '@solus/client-core/pairing'
import type { HostOperatingSystem } from '@solus/contracts/types'

export type PairingPhase = 'empty' | 'looking' | 'found' | 'pairing' | 'paired' | 'error'

export interface BridgeMachine {
  name: string
  os?: HostOperatingSystem
  installationId?: string
}

const OS_NAMES = { macos: 'macOS', windows: 'Windows', linux: 'Linux' } satisfies Record<HostOperatingSystem, string>

export function operatingSystemName(os: HostOperatingSystem | undefined): string {
  return os ? OS_NAMES[os] : ''
}

export function pairingStatusLine(phase: PairingPhase, hostName: string): string {
  switch (phase) {
    case 'looking': return 'Looking up host…'
    case 'found': return 'Ready to pair'
    case 'pairing': return `Pairing with ${hostName}…`
    case 'paired': return `Paired with ${hostName}`
    case 'error': return 'Couldn’t pair'
    default: return ''
  }
}

const DESKTOP_OS = new Map<string, HostOperatingSystem>([['darwin', 'macos'], ['win32', 'windows'], ['linux', 'linux']])

export function thisDevice(platform: string, userAgent: string): BridgeMachine {
  const os = platform === 'web' ? browserOs(userAgent) : DESKTOP_OS.get(platform)
  if (/iPhone/.test(userAgent)) return { name: 'This iPhone', os }
  if (/iPad/.test(userAgent)) return { name: 'This iPad', os }
  return { name: os === 'macos' ? 'This Mac' : platform === 'web' ? 'This browser' : 'This PC', os }
}

function browserOs(userAgent: string): HostOperatingSystem | undefined {
  if (/Android/.test(userAgent)) return undefined
  if (/Mac OS|iPhone|iPad/.test(userAgent)) return 'macos'
  if (/Windows/.test(userAgent)) return 'windows'
  if (/Linux/.test(userAgent)) return 'linux'
  return undefined
}

const LOOKUP_TIMEOUT_MS = 3_000

export async function lookUpHost(url: string, signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<BridgeMachine> {
  const health = await readHostHealth(fetchImpl, url, AbortSignal.any([signal, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)]))
  return health ? { name: health.name || urlHost(url), os: health.os, installationId: health.installationId } : { name: urlHost(url) }
}

export function pairingPhase(state: {
  targetUrl: string
  host: BridgeMachine | null
  isPairing: boolean
  isPaired: boolean
  failedUrl: string | null
}): PairingPhase {
  if (state.isPaired) return 'paired'
  if (state.isPairing) return 'pairing'
  if (state.failedUrl !== null && state.failedUrl === state.targetUrl) return 'error'
  if (!state.targetUrl) return 'empty'
  return state.host ? 'found' : 'looking'
}

export function pairedHoldMs(): number {
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900
}
