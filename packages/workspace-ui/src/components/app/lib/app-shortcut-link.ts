import { hostAddressOf, type AppShortcutTarget } from '@solus/contracts/app-shortcuts'
import { appShortcutLinkOf } from '@solus/contracts/app-shortcut-links'

export type ShortcutDevice = 'mac' | 'windows' | 'linux' | 'handheld' | 'other'

export type BrowserAgent = Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>

export function shortcutDeviceOf(agent: BrowserAgent): ShortcutDevice {
  if (/\b(?:iPhone|iPad|iPod|Android)\b/.test(agent.userAgent)) return 'handheld'
  if (/\bMacintosh\b/.test(agent.userAgent) && agent.maxTouchPoints > 1) return 'handheld'
  const platform = agent.platform.toLowerCase()
  const userAgent = agent.userAgent.toLowerCase()
  if (platform.includes('win') || userAgent.includes('windows')) return 'windows'
  if (platform.includes('linux') || userAgent.includes('linux') || userAgent.includes('cros')) return 'linux'
  if (platform.includes('mac') || userAgent.includes('mac')) return 'mac'
  return 'other'
}

export type DesktopSystem = 'mac' | 'windows' | 'linux'

export interface DesktopDownload {
  system: DesktopSystem
  label: string
  url: string
}

export const DESKTOP_DOWNLOADS: readonly DesktopDownload[] = [
  { system: 'mac', label: 'Download for Mac (Apple silicon)', url: 'https://solus.sh/api/download' },
  { system: 'windows', label: 'Download for Windows (x64)', url: 'https://solus.sh/api/download?platform=windows' },
  { system: 'linux', label: 'Download for Linux (x64)', url: 'https://solus.sh/api/download?platform=linux' },
]

export function linkAddressOf(routeUrl: string | null | undefined): string | null {
  if (!routeUrl) return null
  let url: URL
  try {
    url = new URL(routeUrl)
  } catch {
    return null
  }
  const protocol = url.protocol === 'ws:' ? 'http:' : url.protocol === 'wss:' ? 'https:' : url.protocol
  return hostAddressOf(`${protocol}//${url.host}`)
}

export interface AppShortcutLinkInput {
  target: AppShortcutTarget
  appName: string
  hostUrl: string | null
  accountSubject: string | null
  device: ShortcutDevice
}

export type AppShortcutLinkNote =
  | 'handheld'
  | 'other-system'
  | 'host-not-shared'

export interface AppShortcutLinkPlan {
  link: string | null
  downloads: readonly DesktopDownload[]
  note: AppShortcutLinkNote | null
}

export function appShortcutLinkPlan(input: AppShortcutLinkInput): AppShortcutLinkPlan {
  if (input.device === 'handheld') return { link: null, downloads: [], note: 'handheld' }
  if (input.device === 'other') return { link: null, downloads: DESKTOP_DOWNLOADS, note: 'other-system' }
  const address = linkAddressOf(input.hostUrl)
  const link = appShortcutLinkOf({
    target: input.target,
    name: input.appName,
    offer: { address, account: input.accountSubject },
  })
  const device = input.device
  const downloads = [...DESKTOP_DOWNLOADS].sort((a, b) => Number(b.system === device) - Number(a.system === device))
  return { link, downloads, note: !address && !input.accountSubject ? 'host-not-shared' : null }
}

export const APP_SHORTCUT_LINK_NOTES = {
  handheld: 'App shortcuts are a feature of Solus for desktop, on a Mac, Windows, or Linux computer. Open this app in a browser there to add one.',
  'other-system': 'Solus for desktop runs on Mac, Windows, and Linux. There, this app can get an app shortcut.',
  'host-not-shared': 'This page reaches the host in a way that Solus for desktop cannot use. The link works when Solus on this computer already has this host.',
} satisfies Record<AppShortcutLinkNote, string>
