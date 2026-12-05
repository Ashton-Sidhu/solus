import type { AppAccess, PairedDevice } from '@solus/contracts/host-api'
import { relativeTime } from '../../../lib/relative-time'

const APP_ACCESS_LABELS = {
  read: 'Read',
  write: 'Read and write',
  full: 'Full',
} satisfies Record<AppAccess, string>

export function appAccessLabel(access: AppAccess): string {
  return APP_ACCESS_LABELS[access]
}

export function pairedDeviceDetail(device: PairedDevice, isConnected: boolean, now = Date.now()): string {
  const access = device.app ? `${appAccessLabel(device.app.access)} access · ` : ''
  if (device.revokedAt !== null) return `${access}Revoked ${relativeTime(device.revokedAt, now)}`
  const seen = device.app
    ? hasAppConnected(device) ? `Last connected ${relativeTime(device.lastSeenAt, now)}` : 'Not connected yet'
    : isConnected ? 'Connected now' : `Last seen ${relativeTime(device.lastSeenAt, now)}`
  return `${access}${seen} · paired ${relativeTime(device.pairedAt, now)}`
}

export function hasAppConnected(device: PairedDevice): boolean {
  return device.lastSeenAt > device.pairedAt
}

export function revokeAllAppsQuestion(count: number, hostName: string): string {
  return `Disconnect ${count === 1 ? 'the connected app' : `all ${count} connected apps`}? ${count === 1 ? 'It loses' : 'They lose'} access to ${hostName} at once, and must sign in again.`
}

export function devicesWithAccess(devices: readonly PairedDevice[]): PairedDevice[] {
  return devices.filter((device) => !device.app && device.revokedAt === null)
}

export function isPhoneLabel(label: string): boolean {
  return /\b(iphone|ipad|android|phone|pixel|galaxy|tablet)\b/i.test(label)
}
