import type { BrowserPage } from '@solus/contracts/browser-types'
import { actorFor, ownerKeyOf } from '../admission/actor'
import { isHostOwner, type Principal } from '../admission/principal'
import { visibleSessionIds } from '../data/sessions/session-records'
import type { HostEventPublisher } from '../transport/events/host-event-publisher'

export interface BrowserClients {
  ids(): readonly string[]
  principalOf(clientId: string): Principal | null
}

type PageAccess = Pick<BrowserPage, 'ownerKey' | 'openedBySessionId'>

export function ownsBrowserPage(principal: Principal, { ownerKey }: Pick<BrowserPage, 'ownerKey'>): boolean {
  if (principal.kind === 'system') return true
  return ownerKey === null ? isHostOwner(principal) : ownerKeyOf(actorFor(principal)) === ownerKey
}

export async function visibleBrowserPages<Page extends PageAccess>(principal: Principal, pages: readonly Page[]): Promise<Page[]> {
  const sessionIds = principal.kind === 'guest' ? [] : pages.flatMap((page) =>
    page.openedBySessionId && !ownsBrowserPage(principal, page) ? [page.openedBySessionId] : [])
  const sessions = sessionIds.length > 0 ? await visibleSessionIds(actorFor(principal), [...new Set(sessionIds)]) : new Set<string>()
  return pages.filter((page) => ownsBrowserPage(principal, page) || (page.openedBySessionId !== undefined && sessions.has(page.openedBySessionId)))
}

export async function browserPageVisibleTo(principal: Principal, page: PageAccess): Promise<boolean> {
  return (await visibleBrowserPages(principal, [page])).length > 0
}

export function pageForViewer(principal: Principal, page: BrowserPage, controls = false): BrowserPage {
  if (!ownsBrowserPage(principal, page)) return { ...page, downloads: undefined }
  return controls && page.control?.controller === 'another-viewer'
    ? { ...page, control: { ...page.control, controller: 'you' } }
    : page
}

export class BrowserPagePublisher {
  constructor(
    private readonly events: HostEventPublisher,
    private readonly clients: BrowserClients,
    private readonly controls: (browserPageId: string, clientId: string) => boolean,
  ) {}

  changed(page: BrowserPage): void {
    if (!page.downloads?.length && page.control?.controller !== 'another-viewer') {
      void this.events.broadcast('browser.pageChanged', { page })
      return
    }
    for (const clientId of this.clients.ids()) {
      const principal = this.clients.principalOf(clientId)
      if (!principal) continue
      const controls = this.controls(page.browserPageId, clientId)
      void this.events.publish(clientId, 'browser.pageChanged', {
        page: pageForViewer(principal, page, controls),
      })
    }
  }

  async audienceChanged(pages: readonly BrowserPage[], hideFrom: (browserPageId: string, clientId: string) => Promise<void>): Promise<void> {
    if (pages.length === 0) return
    await Promise.all(this.clients.ids().map(async (clientId) => {
      const principal = this.clients.principalOf(clientId)
      if (!principal) return
      const visible = new Set(await visibleBrowserPages(principal, pages))
      for (const page of pages) {
        if (visible.has(page)) {
          const controls = this.controls(page.browserPageId, clientId)
          void this.events.publish(clientId, 'browser.pageChanged', { page: pageForViewer(principal, page, controls) })
          continue
        }
        void this.events.publish(clientId, 'browser.pageClosed', { browserPageId: page.browserPageId })
        await hideFrom(page.browserPageId, clientId)
      }
    }))
  }
}
