import type { AppAccess } from '@solus/contracts/host-api'
import type { OutsideAppGuide } from '@solus/contracts/outside-apps'
import { relativeTime } from '../../lib/time'
import type { ConnectedApp, HostAppPairCode } from './host-access'
import { appAccessLabel, PHONE_APP_GUIDES } from './outside-app-setup'


const APP_LINES = new Map([
  ['claude', 'Anthropic'],
  ['chatgpt', 'OpenAI'],
  ['grok-bot', 'xAI'],
  ['poke', 'Text messages'],
  ['muse', 'Meta'],
  ['instinct', 'Personal assistant'],
])

export function appMakerLine(guideId: string): string {
  return APP_LINES.get(guideId) ?? ''
}

export type OutsideAppRowStatus = 'connect' | 'needs-address' | 'connected'

export interface OutsideAppRow {
  key: string
  name: string
  line: string
  logoId: string | null
  guide: OutsideAppGuide | null
  status: OutsideAppRowStatus
  grants: ConnectedApp[]
}

export function outsideAppDirectory(input: {
  apps: readonly ConnectedApp[] | null
  hasInternetAddress: boolean | null
}): OutsideAppRow[] {
  const apps = [...(input.apps ?? [])].sort((a, b) => b.lastSeenAt - a.lastSeenAt)
  const guideRows = PHONE_APP_GUIDES.map((guide): OutsideAppRow => {
    const grants = apps.filter((app) => app.app.appId === guide.app)
    const status: OutsideAppRowStatus = grants.length > 0 ? 'connected' : input.hasInternetAddress === false ? 'needs-address' : 'connect'
    return {
      key: guide.id,
      name: guide.name,
      line: status === 'connected' ? 'Connected' : appMakerLine(guide.id),
      logoId: guide.id,
      guide,
      status,
      grants,
    }
  })
  const guideApps = new Set(PHONE_APP_GUIDES.map((guide) => guide.app))
  const otherRows = apps
    .filter((app) => !guideApps.has(app.app.appId))
    .map((app): OutsideAppRow => ({
      key: app.deviceId,
      name: app.deviceLabel,
      line: 'Connected',
      logoId: null,
      guide: null,
      status: 'connected',
      grants: [app],
    }))
  return [...guideRows, ...otherRows]
}

export interface ConnectedAppFact {
  label: string
  value: string
}

export function connectedAppFacts(grants: readonly ConnectedApp[], now: number): ConnectedAppFact[] {
  const latest = grants.reduce<ConnectedApp | null>((newest, app) => (newest === null || app.lastSeenAt > newest.lastSeenAt ? app : newest), null)
  if (latest === null) return []
  const first = Math.min(...grants.map((app) => app.pairedAt))
  return [
    { label: 'Connected', value: dayOf(first) },
    {
      label: 'Last used',
      value: latest.lastSeenAt > latest.pairedAt ? `${relativeTime(new Date(latest.lastSeenAt).toISOString(), now)} ago` : 'Not yet',
    },
    { label: 'Can', value: appAccessLabel(latest.app.access) },
  ]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function dayOf(time: number): string {
  const date = new Date(time)
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`
}

export function disconnectQuestion(name: string, grantCount: number) {
  return {
    title: `Disconnect ${name}?`,
    message: grantCount > 1
      ? `Each of its ${grantCount} sign-ins loses access to this host at once. ${name} must sign in again to use it.`
      : `It loses access to this host at once. ${name} must sign in again to use it.`,
  }
}

export type ConnectCode =
  | { kind: 'none' }
  | { kind: 'live'; code: string; timeLeft: string }
  | { kind: 'expired' }

export function connectCode(input: {
  current: HostAppPairCode | null
  before: HostAppPairCode | null
  access: AppAccess
  isBusy: boolean
  now: number
}): ConnectCode {
  const { current } = input
  if (input.isBusy || current === null || current === input.before || current.access !== input.access) return { kind: 'none' }
  const timeLeft = appCodeTimeLeft(current.expiresAt, input.now)
  return timeLeft === null ? { kind: 'expired' } : { kind: 'live', code: current.code, timeLeft }
}

export function appCodeTimeLeft(expiresAt: number, now: number): string | null {
  const seconds = Math.ceil((expiresAt - now) / 1000)
  if (seconds <= 0) return null
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left`
}

export function newSignInOf(apps: readonly ConnectedApp[], guide: OutsideAppGuide, known: ReadonlySet<string>): ConnectedApp | null {
  return apps.find((app) => app.app.appId === guide.app && !known.has(app.deviceId)) ?? null
}
