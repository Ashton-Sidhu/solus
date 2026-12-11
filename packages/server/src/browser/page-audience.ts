import type { BrowserPage } from '@solus/contracts/browser-types'
import { actorFor, ownerKeyOf } from '../admission/actor'
import { isHostOwner, type Principal } from '../admission/principal'
import { visibleSessionIds } from '../data/sessions/session-records'
import type { HostEventPublisher } from '../transport/events/host-event-publisher'

export interface BrowserClients {
  ids(): readonly string[]
  principalOf(clientId: string): Principal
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

export function pageForViewer(principal: Principal, page: BrowserPage): BrowserPage {
  return ownsBrowserPage(principal, page) ? page : { ...page, downloads: undefined }
}

export class BrowserPagePublisher {
  constructor(private readonly events: HostEventPublisher, private readonly clients: BrowserClients) {}

  changed(page: BrowserPage): void {
    if (!page.downloads?.length) {
      void this.events.broadcast('browser.pageChanged', { page })
      return
    }
    for (const clientId of this.clients.ids()) {
      void this.events.publish(clientId, 'browser.pageChanged', { page: pageForViewer(this.clients.principalOf(clientId), page) })
    }
  }

  async audienceChanged(pages: readonly BrowserPage[], hideFrom: (browserPageId: string, clientId: string) => Promise<void>): Promise<void> {
    if (pages.length === 0) return
    await Promise.all(this.clients.ids().map(async (clientId) => {
      const principal = this.clients.principalOf(clientId)
      const visible = new Set(await visibleBrowserPages(principal, pages))
      for (const page of pages) {
        if (visible.has(page)) {
          void this.events.publish(clientId, 'browser.pageChanged', { page: pageForViewer(principal, page) })
          continue
        }
        void this.events.publish(clientId, 'browser.pageClosed', { browserPageId: page.browserPageId })
        await hideFrom(page.browserPageId, clientId)
      }
    }))
  }
}
