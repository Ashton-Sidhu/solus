import type { AppEndpoint } from '../../../contexts/connections/connections.store.svelte'
import type { AppAccess, AppAddress } from '@solus/contracts/host-api'
import type { WorkPolicy } from '@solus/contracts/host-policies'
import { OUTSIDE_APP_GUIDES, type OutsideAppGuide } from '@solus/contracts/outside-apps'
import { preferredAppAddress } from './app-addresses'
import { appAccessLabel } from './paired-devices'

export function claudeMcpAddCommand(address: string): string {
  return `claude mcp add --transport http solus ${address}`
}

export function pairingCodeCountdown(expiresAt: number, now: number): string | null {
  const msLeft = expiresAt - now
  if (msLeft <= 0) return null
  const totalSeconds = Math.ceil(msLeft / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')} left`
}

export type OutsideAppAddressKind = 'internet' | 'internet-or-tailnet' | 'local' | 'any-or-local'

export function outsideAppAddressKind(guide: Pick<OutsideAppGuide, 'needsPublicUrl'> | null, onHostComputer: boolean): OutsideAppAddressKind {
  if (guide?.needsPublicUrl) return 'internet'
  if (!onHostComputer) return 'internet-or-tailnet'
  return guide ? 'local' : 'any-or-local'
}

export interface ChosenAppAddress {
  url: string
  address: AppAddress | null
}

export function outsideAppAddress(kind: OutsideAppAddressKind, endpoint: AppEndpoint): ChosenAppAddress | null {
  const local: ChosenAppAddress = { url: endpoint.localUrl, address: null }
  const chosen = (address: AppAddress | null): ChosenAppAddress | null => (address ? { url: address.url, address } : null)
  switch (kind) {
    case 'local': return local
    case 'internet': return chosen(preferredAppAddress(endpoint.addresses, 'internet'))
    case 'internet-or-tailnet': return chosen(preferredAppAddress(endpoint.addresses, 'internet-or-tailnet'))
    case 'any-or-local': return chosen(preferredAppAddress(endpoint.addresses, 'internet-or-tailnet')) ?? local
  }
}

export function copiedMcpAddress(endpoint: AppEndpoint, onHostComputer: boolean): string | null {
  return outsideAppAddress(onHostComputer ? 'local' : 'internet-or-tailnet', endpoint)?.url ?? null
}

export interface OutsideAppAccessLevel {
  access: AppAccess
  label: string
  phrase: string
  effect: string
}

export const OUTSIDE_APP_ACCESS_LEVELS: readonly OutsideAppAccessLevel[] = [
  { access: 'read', label: appAccessLabel('read'), phrase: 'read', effect: 'Reads works, projects, tasks, automations, sessions, and pull requests. Changes nothing.' },
  { access: 'write', label: appAccessLabel('write'), phrase: 'read and write', effect: 'Also creates and changes records, starts, messages, and stops sessions, and reruns checks.' },
  { access: 'full', label: appAccessLabel('full'), phrase: 'do everything you can', effect: 'Also uses tools that ask for approval in Solus, such as running an automation or merging a pull request.' },
]

export const DEFAULT_OUTSIDE_APP_ACCESS: AppAccess = 'write'

export type OutsideAppAction =
  | {
    kind: 'open'
    label: string
    copy: { text: string; title: string } | null
    link: string
    appLink: string | null
  }
  | { kind: 'commands'; commands: readonly string[] }

export function outsideAppAction(guide: Pick<OutsideAppGuide, 'name' | 'handoff'>, mcpUrl: string): OutsideAppAction {
  const { handoff, name } = guide
  switch (handoff.kind) {
    case 'open':
      return { kind: 'open', label: `Add to ${name}`, copy: null, link: handoff.link(mcpUrl), appLink: null }
    case 'copy-url':
      return { kind: 'open', label: `Copy address and open ${name}`, copy: { text: mcpUrl, title: 'Address copied' }, link: handoff.link, appLink: null }
    case 'copy-message': {
      const message = handoff.message(mcpUrl)
      return { kind: 'open', label: `Copy message and open ${name}`, copy: { text: message, title: 'Message copied' }, link: handoff.link, appLink: handoff.appLink?.(message) ?? null }
    }
    case 'commands':
      return { kind: 'commands', commands: handoff.commands(mcpUrl) }
  }
}

export interface OutsideAppChoice {
  guide: OutsideAppGuide
  denial: string | null
}

export function outsideAppChoices(policy: Pick<WorkPolicy, 'appDenial'>, guides: readonly OutsideAppGuide[] = OUTSIDE_APP_GUIDES): OutsideAppChoice[] {
  return guides.map((guide) => ({ guide, denial: policy.appDenial(guide.app)?.message ?? null }))
}

export interface LinkOpener {
  isWeb: boolean
  openExternal(url: string): Promise<boolean>
  assign(url: string): void
}

const WEB_PAGE = /^https?:\/\//i

export async function openOutsideApp(action: { link: string; appLink: string | null }, opener: LinkOpener): Promise<boolean> {
  for (const url of action.appLink ? [action.appLink, action.link] : [action.link]) {
    if (opener.isWeb && !WEB_PAGE.test(url)) {
      opener.assign(url)
      return true
    }
    if (await opener.openExternal(url).catch(() => false)) return true
  }
  return false
}

export function outsideAppFallback(action: { link: string; appLink: string | null; copy: unknown }, name: string, isWeb: boolean): { label: string; link: string } | null {
  if (action.copy === null || (!isWeb && action.appLink === null)) return null
  return { label: action.appLink === null ? `Open ${name}` : `Get ${name}`, link: action.link }
}

export function outsideAppsKeywords(guides: readonly OutsideAppGuide[] = OUTSIDE_APP_GUIDES): string[] {
  return ['mcp', 'connector', 'another app', 'outside app', 'connect app', 'pairing code', ...guides.map((guide) => guide.name.toLowerCase())]
}
