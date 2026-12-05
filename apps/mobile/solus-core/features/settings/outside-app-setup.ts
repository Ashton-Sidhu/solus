import type { AppAccess, ConnectionsServerInfo } from '@solus/contracts/host-api'
import { OUTSIDE_APP_GUIDES, type OutsideAppGuide } from '@solus/contracts/outside-apps'

export const PHONE_APP_GUIDES: readonly OutsideAppGuide[] = OUTSIDE_APP_GUIDES.filter((guide) => guide.needsPublicUrl)

export const APP_ACCESS_OPTIONS: readonly { access: AppAccess; label: string; phrase: string }[] = [
  { access: 'read', label: 'Read', phrase: 'read' },
  { access: 'write', label: 'Read and write', phrase: 'read and write' },
  { access: 'full', label: 'Full', phrase: 'do everything you can' },
]

export function appAccessPhrase(access: AppAccess): string {
  return APP_ACCESS_OPTIONS.find((option) => option.access === access)?.phrase ?? access
}
export const DEFAULT_APP_ACCESS: AppAccess = 'write'

export function appAccessLabel(access: AppAccess): string {
  return APP_ACCESS_OPTIONS.find((option) => option.access === access)?.label ?? access
}

export function appAccessLine(access: AppAccess, appName: string): string {
  switch (access) {
    case 'read': return `${appName} can read sessions, works, and tasks. It can’t change anything.`
    case 'write': return `${appName} can start and message sessions. It can’t merge or change settings.`
    case 'full': return `${appName} can also change works, run automations, and merge pull requests.`
  }
}

export interface AppSetupAction {
  label: string
  copyText: string | null
  copiedNotice: string | null
  links: readonly string[]
  page: string | null
}

export type AppSetup =
  | { kind: 'needs-public-url' }
  | { kind: 'ready'; action: AppSetupAction;  message: string | null }

export function appSetup(guide: OutsideAppGuide, publicUrl: string | null): AppSetup {
  if (!publicUrl) return { kind: 'needs-public-url' }
  const handoff = guide.handoff
  switch (handoff.kind) {
    case 'open': {
      const link = handoff.link(publicUrl)
      return { kind: 'ready', message: null, action: { label: `Add to ${guide.name}`, copyText: null, copiedNotice: null, links: [link], page: link } }
    }
    case 'copy-url':
      return { kind: 'ready', message: null, action: { label: `Copy address and open ${guide.name}`, copyText: publicUrl, copiedNotice: 'Address copied', links: [handoff.link], page: handoff.link } }
    case 'copy-message': {
      const message = handoff.message(publicUrl)
      const links = handoff.appLink ? [handoff.appLink(message), handoff.link] : [handoff.link]
      return { kind: 'ready', message, action: { label: `Copy message and open ${guide.name}`, copyText: message, copiedNotice: 'Message copied', links, page: handoff.link } }
    }
    case 'commands':
      return { kind: 'ready', message: null, action: { label: 'Copy commands', copyText: handoff.commands(publicUrl).join('\n'), copiedNotice: 'Commands copied', links: [], page: null } }
  }
}

export async function openFirstLink(links: readonly string[], open: (url: string) => Promise<void>): Promise<void> {
  let failure = new Error('No link to open.')
  for (const link of links) {
    try {
      await open(link)
      return
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error))
    }
  }
  throw failure
}

export function showsOutsideApps(info: Pick<ConnectionsServerInfo, 'principal' | 'hostKind'>): boolean {
  return info.hostKind !== 'api' && (info.principal === 'local-owner' || info.principal === 'remote-owner' || info.principal === 'org-member')
}
