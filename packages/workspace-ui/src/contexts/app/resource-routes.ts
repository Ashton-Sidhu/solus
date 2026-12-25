import type { Via } from '@solus/contracts/analytics-events'

import type { PrReviewTab } from '../prs/pr-view.svelte'
import type { PullRequestOpenTarget, WorkspaceContext } from '../workspace/workspace.context.svelte'
import { connectionsNav, type HostPageTab } from '../../components/connections/connections-nav.svelte'
import { pairCodeRequest } from '../../components/connections/lib/access-tab-requests.svelte'
import { sharingAccessRoute } from '../../components/connections/lib/sharing-access'
import { readSessionMeta } from '@solus/client-core/session-meta'
import { findOpenTabForSession } from '../../lib/sessionUtils'
import { toasts } from '../../lib/toasts'
import { noticeUnopenableSession } from '../sharing/unopenable-session'

export type ResourceRoute =
  | { kind: 'workspace' }
  | { kind: 'chat'; workId: string; mode: 'resume' | 'new' }
  | { kind: 'work'; workId: string; title?: string; serverId?: string; via?: Via; threadId?: string; showsReview?: boolean }
  | { kind: 'task'; taskId: string; serverId?: string }
  | { kind: 'session'; sessionId: string; serverId: string }
  | { kind: 'pull-request'; target: PullRequestOpenTarget; serverId?: string; projectDirectory?: string; tab?: PrReviewTab }
  | { kind: 'automation'; automationId: string; serverId: string }
  | { kind: 'app'; slug: string; serverId: string; route?: string }
  | { kind: 'connections'; serverId?: string; tab?: HostPageTab; pair?: boolean }
  | { kind: 'organization' }

export type ResourceRouteKind = ResourceRoute['kind']

export const WORKSPACE_RESOURCE_KINDS: ReadonlySet<ResourceRouteKind> = new Set<ResourceRouteKind>([
  'workspace', 'chat', 'work', 'task', 'session', 'pull-request', 'automation', 'app', 'connections', 'organization',
])

export const GUEST_RESOURCE_KINDS: ReadonlySet<ResourceRouteKind> = new Set<ResourceRouteKind>(['workspace', 'work', 'session'])

export function openResourceInWorkspace(session: WorkspaceContext, route: ResourceRoute): void {
  switch (route.kind) {
    case 'workspace':
      session.openFolio()
      return
    case 'chat':
      void session.openChatForWork(route.workId, route.mode)
      return
    case 'work':
      if (route.serverId) session.worksStore.rememberHost(route.workId, route.serverId)
      if (route.showsReview) session.worksStore.reviews.showReview(route.workId)
      if (route.threadId) session.worksStore.showThread(route.workId, route.threadId)
      void session.openWorkModal(route.workId, route.title, { via: route.via })
      return
    case 'task':
      session.openRoute({ name: 'task', params: route.serverId ? { taskId: route.taskId, serverId: route.serverId } : { taskId: route.taskId } })
      return
    case 'session':
      void openSessionBeside(session, route.sessionId, route.serverId)
      return
    case 'pull-request':
      void session.prReview.openPullRequest(route.target, {
        ctx: route.projectDirectory ? session.ctxForDirectory(route.projectDirectory) : session.ctx,
        serverId: route.serverId,
        tab: route.tab,
      })
      return
    case 'automation':
      session.openAutomations(route.automationId)
      return
    case 'app':
      session.openApp(route.serverId, route.slug, 'companion', route.route)
      return
    case 'connections':
      if (route.serverId && route.pair) {
        pairCodeRequest.ask(route.serverId)
        session.router.navigate(sharingAccessRoute(route.serverId), { replace: false })
        return
      }
      session.showSettings('api-access')
      if (route.serverId) connectionsNav.open(route.serverId, route.tab)
      return
    case 'organization':
      session.showSettings('organization')
      return
  }
}

async function openSessionBeside(session: WorkspaceContext, sessionId: string, serverId: string): Promise<void> {
  try {
    const openTabId = findOpenTabForSession(sessionId, session.tabs, session.sessions.byId, session.tabOrder, undefined, serverId)
    const meta = openTabId ? null : await readSessionMeta(serverId, sessionId)
    const tabId = openTabId ?? (meta ? await session.opening.resumeSession(meta, { background: true }) : null)
    if (tabId === '') return
    if (!tabId) {
      if (!noticeUnopenableSession(serverId, sessionId)) toasts.error("Couldn't find that conversation")
      return
    }
    if (session.hasCompanionPanes) session.openTabAsSurface(tabId)
    else session.selectTab(tabId)
  } catch (error) {
    toasts.error("Couldn't open that conversation", { description: error instanceof Error ? error.message : String(error) })
  }
}
