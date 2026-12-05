import type { AppAddress, PairedDevice } from '@solus/contracts/host-api'
import { OUTSIDE_APP_GUIDES, type OutsideAppGuide } from '@solus/contracts/outside-apps'
import { matchesSearch } from '../../../lib/search-match'
import { relativeTime } from '../../../lib/relative-time'
import { preferredAppAddress } from './app-addresses'
import { appAccessLabel, hasAppConnected } from './paired-devices'


const APP_LINES = {
  claude: 'Anthropic · web, desktop, phone',
  chatgpt: 'OpenAI · custom connector',
  'grok-bot': 'xAI · on your phone',
  poke: 'Assistant over text messages',
  muse: 'Meta’s personal agent',
  instinct: 'Personal assistant',
  cursor: 'Editor · installs in one click',
} satisfies Partial<Record<string, string>>

const hasLine = (guideId: string): guideId is keyof typeof APP_LINES => Object.hasOwn(APP_LINES, guideId)

export const OTHER_APP_LINE = 'Anything that adds a remote MCP server'

export function outsideAppLine(guide: Pick<OutsideAppGuide, 'id' | 'app'>): string {
  if (hasLine(guide.id)) return APP_LINES[guide.id]
  return guide.app === 'local' ? 'Terminal agent' : 'MCP app'
}

export interface DirectoryColumns {
  cloud: OutsideAppGuide[]
  computer: OutsideAppGuide[]
}

export function directoryColumns(guides: readonly OutsideAppGuide[] = OUTSIDE_APP_GUIDES): DirectoryColumns {
  return {
    cloud: guides.filter((guide) => guide.needsPublicUrl),
    computer: guides.filter((guide) => !guide.needsPublicUrl),
  }
}

export function guideMatchesSearch(guide: Pick<OutsideAppGuide, 'id' | 'app' | 'name'>, search: string): boolean {
  return matchesSearch(`${guide.name} ${outsideAppLine(guide)}`, search)
}

export type AppGrant = PairedDevice & { app: NonNullable<PairedDevice['app']> }

export function activeGrants(devices: readonly PairedDevice[]): AppGrant[] {
  return devices.filter((device): device is AppGrant => !!device.app && device.revokedAt === null)
}

export interface GrantMatch {
  byGuide: Map<string, AppGrant[]>
  unmatched: AppGrant[]
}

const searchKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')

export function matchGrants(grants: readonly AppGrant[], guides: readonly OutsideAppGuide[] = OUTSIDE_APP_GUIDES): GrantMatch {
  const byGuide = new Map<string, AppGrant[]>()
  const unmatched: AppGrant[] = []
  const localGuides = guides.filter((guide) => guide.app === 'local')
  for (const grant of [...grants].sort((a, b) => b.pairedAt - a.pairedAt)) {
    const guide = grant.app.appId === 'local' ? localGuideOf(grant.deviceLabel, localGuides) : guides.find((candidate) => candidate.app === grant.app.appId)
    if (!guide) {
      unmatched.push(grant)
      continue
    }
    const list = byGuide.get(guide.id)
    if (list) list.push(grant)
    else byGuide.set(guide.id, [grant])
  }
  return { byGuide, unmatched }
}

function localGuideOf(label: string, localGuides: readonly OutsideAppGuide[]): OutsideAppGuide | undefined {
  const key = searchKey(label)
  return localGuides.find((guide) => key.includes(searchKey(guide.name)))
    ?? localGuides.find((guide) => key.includes(searchKey(guide.name.split(' ')[0] ?? '')))
    ?? localGuides[0]
}

export function hasInternetAddress(endpoint: { addresses: readonly AppAddress[] } | null): boolean | null {
  return endpoint ? preferredAppAddress(endpoint.addresses, 'internet') !== null : null
}

export type AppRowState = 'connect' | 'connected' | 'needs-address' | 'cant-reach' | 'not-allowed'

export function appRowState(input: { needsPublicUrl: boolean; hasGrant: boolean; hasInternetAddress: boolean | null; isDenied: boolean }): AppRowState {
  const isCut = input.needsPublicUrl && input.hasInternetAddress === false
  if (input.hasGrant) return isCut ? 'cant-reach' : 'connected'
  if (input.isDenied) return 'not-allowed'
  return isCut ? 'needs-address' : 'connect'
}

export interface GrantFacts {
  connected: string
  lastUsed: string
  access: string
}

export function grantFacts(grant: AppGrant, now = Date.now()): GrantFacts {
  return {
    connected: new Date(grant.pairedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
    lastUsed: hasAppConnected(grant) ? relativeTime(grant.lastSeenAt, now) : 'Not used yet',
    access: appAccessLabel(grant.app.access),
  }
}

export function hasNewGrant(grantIdsAtOpen: ReadonlySet<string>, grants: readonly AppGrant[]): boolean {
  return grants.some((grant) => !grantIdsAtOpen.has(grant.deviceId))
}

export function commandsText(commands: readonly string[]): string {
  return commands.join('\n')
}
