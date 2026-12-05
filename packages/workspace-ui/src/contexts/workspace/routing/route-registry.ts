import type { Component } from 'svelte'
import type { DiffScope } from '@solus/contracts/types'
import type { PrReviewTarget } from '@solus/contracts/providers'
import type { ReviewGuideTarget } from '@solus/contracts/review'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { repositoryOfContext } from '../../prs/project-prs.svelte'

/** The prefix of a codebase scope in an MCP settings link: `settings/mcp/codebase:<id>`. */
const MCP_CODEBASE_SCOPE = 'codebase:'

/**
 * Every destination Solus can navigate to, declared once.
 *
 * A descriptor is the single place a destination states what it needs: how its
 * params survive a round-trip through a URL (`parse`/`serialize`), where it is
 * allowed to sit (`placement`), which surfaces count as the same subject
 * (`surfaceKey`), how wide it opens (`defaultWeight`), and which module renders it
 * (`component`). Adding a destination is one entry here — no store method, no
 * boolean flag, no branch in the outlet.
 *
 * Params are plain, serializable data: the identity of a destination, never a
 * live payload. Anything heavy or fetched (a PR's worktree) is produced by
 * `resolve` and held in the router's capped cache, which is what makes a
 * location persistable and deep-linkable.
 */

export type SettingsTab =
  | 'account'
  | 'agent-profile'
  | 'organization'
  | 'policy'
  | 'host'
  | 'chat'
  | 'sessions'
  | 'general'
  | 'appearance'
  | 'notifications'
  | 'source-control'
  | 'codebases'
  | 'review'
  | 'providers'
  | 'usage'
  | 'api-access'
  | 'sharing'
  | 'cloud'
  | 'tools'
  | 'integrations'
  | 'mcp'
  | 'skills'
  | 'devices'
  | 'voice'
  | 'telemetry'
  | 'experimental'
  | 'projects' // Legacy links resolve to Providers with a project scope.
  | 'keybindings'
  | 'webhooks'
  | 'vault'

const SETTINGS_TABS: ReadonlySet<string> = new Set<SettingsTab>([
  'account',
  'agent-profile',
  'organization',
  'policy',
  'host',
  'chat',
  'sessions',
  'general',
  'appearance',
  'notifications',
  'source-control',
  'codebases',
  'review',
  'providers',
  'usage',
  'api-access',
  'sharing',
  'cloud',
  'tools',
  'integrations',
  'mcp',
  'skills',
  'devices',
  'voice',
  'telemetry',
  'experimental',
  'projects',
  'keybindings',
  'webhooks',
  'vault',
])

function isSettingsTab(value: string): value is SettingsTab {
  return SETTINGS_TABS.has(value)
}

/** Which face of a change the review pane is showing. */
export type ReviewView = 'map' | 'guide' | 'lens' | 'diff'

const REVIEW_VIEWS: ReadonlySet<string> = new Set<ReviewView>(['map', 'guide', 'lens', 'diff'])

function isReviewView(value: string): value is ReviewView {
  return REVIEW_VIEWS.has(value)
}

/** The sections of an app's Manage page (docs/plans/apps.md §9.2), in the order the page lists them. */
export const APP_MANAGE_SECTIONS = [
  'overview', 'activity', 'workflows', 'sessions', 'schedules', 'webhooks',
  'signals', 'operations', 'versions', 'deployment', 'secrets', 'config', 'files',
] as const
export type AppManageSection = (typeof APP_MANAGE_SECTIONS)[number]

function isAppManageSection(value: string): value is AppManageSection {
  return APP_MANAGE_SECTIONS.some((section) => section === value)
}

/** The params each destination carries. Serializable by construction. */
export interface RouteParams {
  /** The conversation, named by the session it shows. No `sessionId` means the
   *  active-tab pool; naming one pins that conversation into the pane. A tab is
   *  where a session is currently rendered, which is the workspace's business
   *  to resolve — routing never carries one. */
  chat: { sessionId?: string; serverId?: string }
  /** A prompt being written that has no session and no tab yet. The id is
   *  identity only — the draft it names lives in `workspace.drafts.sessionDrafts`,
   *  because a location must stay serializable. */
  draft: { draftId: string }
  tasks: Record<string, never>
  task: { taskId: string; serverId?: string }
  prs: { projectPath?: string }
  /** The query surface over the host's `metrics.db`. A trace id opens that
   *  turn's detail panel beside the list — the trace id is the turn's identity,
   *  so the waterfall is deep-linkable and survives the list that led to it. A
   *  span id lands the waterfall on that span's detail — how an event-listing
   *  row drills into its own span. An organization id is the Organization
   *  scope: that organization's turns from Solus Cloud, for its owners; its
   *  open turn is named by its host and trace, since a trace id is unique only
   *  on the host that recorded it. */
  insights: { traceId?: string; spanId?: string; sessionId?: string; organizationId?: string; hostId?: string }
  reviewMode: Record<string, never>
  /** `webhooks` is the Webhooks page's view (its filters and the open webhook),
   *  as query text, so a link opens the same view (docs/plans/webhooks.md §4).
   *  `codebase` is the codebase that the Codebases page shows: its id, or
   *  `new` for the form of a new one (docs/plans/codebases.md §9). On the MCP
   *  page it is the codebase of the page's scope, in place of `projectCwd`. */
  settings: { tab?: SettingsTab; projectCwd?: string; webhooks?: string; codebase?: string; host?: string }
  /** `tab` names the group the page opens on; absent, the page keeps its own choice. */
  folio: { tab?: 'apps' }
  automations: { automationId?: string }
  /** The notifications hub (plans/015): every source's notifications addressed to the person. */
  notifications: Record<string, never>
  plan: { planId: string | null; serverId?: string }
  /** A work id is host-local. The host stays in the route so a cloud-served
   *  client can restore or deep-link the work without guessing a connection. */
  work: { workId: string; serverId?: string }
  automation: { automationId: string | null; serverId?: string }
  /** A goal belongs to a thread, so the pane names the session — not whichever
   *  tab happened to open it, which may since have closed. */
  goal: { sessionId: string; serverId?: string }
  /** What a session produced or linked, and what the sessions it started did.
   *  Names the session, as `goal` does, not the tab that opened it. */
  artifacts: { sessionId: string; serverId?: string }
  /** One app on one host (docs/plans/apps.md §9). `slug` is the app's slug; an
   *  app id resolves too, for a link that knows only the id. Without a host the
   *  surface takes the first connected host that has the app. `view` is absent
   *  for the app itself and `manage` for its Manage page; `section` is where
   *  the reader is on that page. */
  app: { slug: string; serverId?: string; view?: 'manage'; section?: AppManageSection }
  /** The review surface reads the source tab's checkout. An absent scope
   *  selects the checkout comparison or the linked guide's own comparison. */
  review: {
    sourceTabId: string
    view?: ReviewView
    scope?: DiffScope
    filePath?: string
    /** A portable target can resolve to a host-managed checkout outside the
     * source session's project. These fields are supplied by the ready guide
     * status and stay host-scoped. */
    target?: ReviewGuideTarget
    guideKey?: string
    cwd?: string
    serverId?: string
  }
  prReview: {
    number: number
    title?: string
    cwd?: string
    serverId?: string
    /** Present for a host URL so a number can never open in the wrong repo. */
    expectedRepo?: { host: string; owner: string; repo: string }
  }
  prDiff: { number: number; cwd?: string; serverId?: string }
  /** A file tree is a view of one directory on one host. Keep that target in
   *  the route so a draft becoming a session cannot change or reload the pane. */
  files: { serverId: string; cwd: string; path?: string; line?: number }
  /** The conversation names a message. The session tree names the provider tool call. */
  subagent: { sessionId: string; serverId?: string } &
    ({ messageId: string; toolId?: never } | { toolId: string; messageId?: never })
  /** The running UI, at a chosen viewport. Naming a page deep-links it; an
   *  absent id follows whichever page the browser store last made active, which
   *  is how "an agent asked for a surface" lands somewhere. */
  browser: { browserPageId?: string; serverId?: string }
  /** Native device previews for one session (docs/plans/native-devices.md).
   *  Without a session the pane follows the focused conversation. A
   *  `surfaceId` names an extra Devices tab, which shows its own device. */
  devices: { sessionId?: string; serverId?: string; surfaceId?: string }
  /** The record of a session on a host that cannot open its transcript: the
   *  organization's workspace service while the runner is offline
   *  (docs/plans/cloud-service-model.md R8). Read-only. */
  sessionRecord: { sessionId: string; serverId: string; viaParentId?: string; linkedHostId?: string }
}

export type RouteName = keyof RouteParams

/** A destination plus the params that identify it — the unit of navigation. */
export type RouteRef<K extends RouteName = RouteName> = K extends RouteName
  ? { name: K; params: RouteParams[K] }
  : never

/**
 * Where a route may sit (docs/plans/companion-surfaces.md).
 * - `destination` — the leading pane. A place the user navigates to.
 * - `surface` — the companion strip. A thing inspected beside the destination.
 * - `either` — a conversation or a page that can also be the destination or a surface.
 */
export type Placement = 'destination' | 'surface' | 'either'

/** Everything the router and the outlet need from a destination. */
export interface RouteDescriptor<K extends RouteName> {
  /** Total: returns null on unparseable input rather than throwing, so an
   *  untrusted URL drops one pane instead of failing the whole location. */
  parse: (segment: string) => RouteParams[K] | null
  serialize: (params: RouteParams[K]) => string
  placement: Placement
  /** The subject a surface shows, without its detail. Two refs with the same
   *  key are one surface: opening the second updates the first in place.
   *  Defaults to the serialized params. */
  surfaceKey?: (params: RouteParams[K]) => string
  /** The surface draws a shared-height header that consumes the window-control
   *  lead inset itself. Page outlets must not add a second titlebar-height pad. */
  ownsTitlebarChrome?: boolean
  /** Mounted once and hidden, never unmounted by navigation. The outlet skips
   *  route-driven mounting for these; their pool owns the lifecycle. */
  keepAlive?: boolean
  /** Fraction of the split area this route claims when it opens a pane. */
  defaultWeight?: number
  /** Lazy module for the surface. Absent when the shell renders the route
   *  itself (`chat`, whose pool is hoisted out of the pane loop). */
  component?: () => Promise<{ default: Component<any> }>
  /** Params → live payload, fetched on entry and held in the router's LRU. */
  resolve?: (params: RouteParams[K], ctx: RouteResolveContext) => Promise<PrReviewTarget>
}

/** What a descriptor's `resolve` is handed: the IPC surface plus the caller's
 *  project scope, with no reference back to the pane it is filling. */
export interface RouteResolveContext {
  api: HostApi
  ipc: (cwd?: string) => import('@solus/contracts/types').IpcContext
}

type RouteTable = { [K in RouteName]: RouteDescriptor<K> }

const optional = (value: string): string | undefined => value || undefined

/**
 * The one grammar for a host-scoped id: `<id>~<serverId>` inside the id's own
 * segment, so multi-segment routes stay `/`-splittable. `~` never appears in
 * the ids Solus mints, and the last `~` wins on parse.
 */
function serializeScopedId(id: string, serverId?: string): string {
  return serverId ? `${id}~${serverId}` : id
}

/** A route id and the host it is scoped to, where the segment named one. */
interface ScopedId {
  id: string
  serverId?: string
}

function parseScopedId(segment: string): ScopedId {
  const separator = segment.lastIndexOf('~')
  if (separator === -1) return { id: segment }
  const serverId = segment.slice(separator + 1)
  const id = segment.slice(0, separator)
  return serverId ? { id, serverId } : { id }
}

/**
 * A diff scope inside one path segment. `~` separates a scope's own fields, so
 * the segment never collides with the `/` the codec splits on or with the file
 * path that follows it.
 */
function serializeDiffScope(scope: DiffScope | undefined): string {
  if (!scope || scope.kind === 'session') return 'session'
  if (scope.kind === 'working-tree' || scope.kind === 'branch') return scope.kind
  if (scope.kind === 'turn') return `turn~${scope.index}`
  return ['pr', scope.baseSha].join('~')
}

function parseDiffScope(segment: string | undefined): DiffScope {
  const [kind, ...fields] = (segment ?? '').split('~')
  if (kind === 'working-tree') return { kind: 'working-tree' }
  if (kind === 'turn' && /^\d+$/.test(fields[0] ?? '')) return { kind: 'turn', index: Number(fields[0]) }
  // A route from before stacked PRs were removed carries two more fields; they are ignored.
  if (kind === 'pr' && fields[0]) return { kind: 'pr', baseSha: fields[0] }
  return { kind: 'session' }
}

export const ROUTES: RouteTable = {
  chat: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      return serverId && id
        ? { sessionId: id, serverId }
        : { sessionId: optional(s) }
    },
    serialize: (p) => p.sessionId ? serializeScopedId(p.sessionId, p.serverId) : '',
    placement: 'either',
    // The pool owns a chat's lifecycle: the leading pane renders it hidden
    // rather than unmounted, so navigation never tears a conversation down.
    // A chat pinned into a companion pane mounts eagerly through the outlet,
    // so sending a draft does not cross a module-loading boundary.
    keepAlive: true,
  },
  draft: {
    parse: (s) => (s ? { draftId: s } : null),
    serialize: (p) => p.draftId,
    // A second composition can sit beside the first and become a chat surface
    // when it is sent.
    placement: 'either',
    // The pane shell renders this primary creation surface eagerly. It still
    // unmounts on navigation; the prompt itself lives in `sessionDrafts`.
  },
  tasks: {
    parse: () => ({}),
    serialize: () => '',
    placement: 'destination',
    // Workspace list pages keep one fixed header position when the session
    // sidebar changes; their own top measure clears the page controls.
    ownsTitlebarChrome: true,
    component: () => import('../../../components/tasks/TasksPage.svelte'),
  },
  // One task, deep-linkable. A surface beside the board or the conversation;
  // maximize gives it the full width.
  task: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      if (!id) return null
      return serverId ? { taskId: id, serverId } : { taskId: id }
    },
    serialize: (p) => serializeScopedId(p.taskId, p.serverId),
    placement: 'surface',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/tasks/task-page/TaskPage.svelte'),
  },
  prs: {
    parse: (s) => ({ projectPath: optional(s) }),
    serialize: (p) => p.projectPath ?? '',
    placement: 'destination',
    // The review panel beside the list paints its chrome band to the window's
    // top edge, so an outlet-level pad would read as an empty strip above it.
    // The list keeps the same fixed top measure in either sidebar state.
    ownsTitlebarChrome: true,
    component: () => import('../../../components/prs/PrsPage.svelte'),
  },
  // A turn opens as a panel beside the list, PRs-style: the params name the
  // open turn, so the page and the turn are one destination and one surface.
  // `session/<id>` opens a session's own page instead: every turn of one
  // session on one axis. `org/<id>` is the Organization scope, and
  // `org/<id>/<host>/<trace>[/<span>]` one of its turns. The words are reserved; a trace
  // id is a hex hash and never reads "session" or "org".
  insights: {
    parse: (s) => {
      if (!s) return {}
      const [traceId, spanId, ...rest] = s.split('/')
      if (!traceId) return {}
      if (traceId === 'session') return spanId ? { sessionId: spanId } : {}
      if (traceId === 'org') {
        if (!spanId) return {}
        const [hostId, orgTraceId, orgSpanId] = rest
        if (!hostId || !orgTraceId) return { organizationId: spanId }
        return orgSpanId
          ? { organizationId: spanId, hostId, traceId: orgTraceId, spanId: orgSpanId }
          : { organizationId: spanId, hostId, traceId: orgTraceId }
      }
      return spanId ? { traceId, spanId } : { traceId }
    },
    serialize: (p) =>
      p.organizationId
        ? `org/${p.organizationId}${p.hostId && p.traceId ? `/${p.hostId}/${p.traceId}${p.spanId ? `/${p.spanId}` : ''}` : ''}`
        : p.sessionId
          ? `session/${p.sessionId}`
          : p.traceId
            ? (p.spanId ? `${p.traceId}/${p.spanId}` : p.traceId)
            : '',
    // A page from the sidebar, a surface beside the conversation it measures.
    placement: 'either',
    // One console: opening a turn or a session in it updates the surface in place.
    surfaceKey: () => 'insights',
    // Keeps the console at the same fixed top measure as the other workspace
    // pages whether or not the session sidebar is showing.
    ownsTitlebarChrome: true,
    component: () => import('../../../components/insights/InsightsPage.svelte'),
  },
  reviewMode: {
    parse: () => ({}),
    serialize: () => '',
    placement: 'destination',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/review-mode/ReviewModeHost.svelte'),
  },
  settings: {
    parse: (s) => {
      const [tab, ...cwd] = s.split('/')
      let settingsTab: SettingsTab | undefined
      if (tab) {
        if (!isSettingsTab(tab)) return null
        settingsTab = tab === 'projects' ? 'providers' : tab
      }
      const rest = optional(cwd.join('/'))
      if (settingsTab === 'webhooks') return rest ? { tab: settingsTab, webhooks: rest } : { tab: settingsTab }
      if (settingsTab === 'codebases') return rest ? { tab: settingsTab, codebase: rest } : { tab: settingsTab }
      // The MCP page's scope can be a codebase (docs/plans/project-mcp-servers.md): `mcp/codebase:<id>`. A folder path starts with `/` or `~`.
      if (settingsTab === 'mcp' && rest?.startsWith(MCP_CODEBASE_SCOPE)) return { tab: settingsTab, codebase: rest.slice(MCP_CODEBASE_SCOPE.length) }
      // Sharing & access and Solus Cloud name their host, as T3 Code's `/settings/access?machine=` does.
      if (settingsTab === 'sharing' || settingsTab === 'cloud') return rest ? { tab: settingsTab, host: rest } : { tab: settingsTab }
      return {
        tab: settingsTab,
        projectCwd: rest,
      }
    },
    serialize: (p) => {
      if (p.tab === 'webhooks') return p.webhooks ? `webhooks/${p.webhooks}` : 'webhooks'
      if (p.tab === 'codebases') return p.codebase ? `codebases/${p.codebase}` : 'codebases'
      if (p.tab === 'mcp' && p.codebase) return `mcp/${MCP_CODEBASE_SCOPE}${p.codebase}`
      if (p.tab === 'sharing' || p.tab === 'cloud') return p.host ? `${p.tab}/${p.host}` : p.tab
      return p.projectCwd ? `${p.tab === 'projects' ? 'providers' : p.tab ?? 'providers'}/${p.projectCwd}` : p.tab === 'projects' ? 'providers' : p.tab ?? ''
    },
    placement: 'destination',
    // The router holds Settings over the panes; it does not replace a destination.
    component: () => import('../../../components/settings/SettingsDialog.svelte'),
  },
  folio: {
    parse: (s) => (s === 'apps' ? { tab: 'apps' } : {}),
    serialize: (p) => p.tab ?? '',
    placement: 'destination',
    // The workspace paints to the window's top edge and keeps one fixed header
    // position when the session sidebar changes.
    ownsTitlebarChrome: true,
    component: () => import('../../../components/workspace/WorkspacePage.svelte'),
  },
  automations: {
    parse: (s) => ({ automationId: optional(s) }),
    serialize: (p) => p.automationId ?? '',
    placement: 'destination',
    // Keep the list aligned with Tasks, Pull Requests, and Workspace instead of
    // applying a second top inset when the session sidebar collapses.
    ownsTitlebarChrome: true,
    component: () => import('../../../components/automations/AutomationsPage.svelte'),
  },
  notifications: {
    parse: () => ({}),
    serialize: () => '',
    placement: 'destination',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/notifications/NotificationsPage.svelte'),
  },
  plan: {
    // A streamed plan has no id yet — the gallery browser fills the pane — so
    // an empty segment is a valid location, not a parse failure.
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      return serverId ? { planId: id || null, serverId } : { planId: s || null }
    },
    serialize: (p) => serializeScopedId(p.planId ?? '', p.serverId),
    placement: 'surface',
    component: () => import('../../../components/plan/PlanPane.svelte'),
  },
  work: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      if (!id) return null
      return serverId ? { workId: id, serverId } : { workId: id }
    },
    serialize: (p) => serializeScopedId(p.workId, p.serverId),
    placement: 'surface',
    // The pane shell loads WorkPane itself, behind the skeleton the pane draws
    // for its content read.
  },
  automation: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      return serverId ? { automationId: id || null, serverId } : { automationId: s || null }
    },
    serialize: (p) => serializeScopedId(p.automationId ?? '', p.serverId),
    placement: 'surface',
    component: () => import('../../../components/automations/AutomationPane.svelte'),
  },
  goal: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      if (!id) return null
      return serverId ? { sessionId: id, serverId } : { sessionId: id }
    },
    serialize: (p) => serializeScopedId(p.sessionId, p.serverId),
    placement: 'surface',
    defaultWeight: 0.34,
    // No component: the goal surface only exists in the shells that have no
    // project panel to put it in (mobile web), which renders its own.
  },
  artifacts: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      if (!id) return null
      return serverId ? { sessionId: id, serverId } : { sessionId: id }
    },
    serialize: (p) => serializeScopedId(p.sessionId, p.serverId),
    // A surface beside its conversation; "in main pane" makes it the
    // destination. An open that names no target must say `companion`.
    placement: 'either',
    surfaceKey: (p) => p.sessionId,
    defaultWeight: 0.30,
    component: () => import('../../../components/session/artifacts/ArtifactsSurface.svelte'),
  },
  app: {
    parse: (s) => {
      const [head = '', view, section] = s.split('/')
      const { id, serverId } = parseScopedId(head)
      if (!id) return null
      const params: RouteParams['app'] = serverId ? { slug: id, serverId } : { slug: id }
      if (view === 'manage') {
        params.view = 'manage'
        if (section && isAppManageSection(section)) params.section = section
        // The Source section moved into Overview. An old link opens Overview.
        else if (section === 'source') params.section = 'overview'
      }
      return params
    },
    serialize: (p) =>
      [serializeScopedId(p.slug, p.serverId), ...(p.view === 'manage' ? ['manage', ...(p.section ? [p.section] : [])] : [])].join('/'),
    // The destination from the Workspace page or a link, a surface beside the
    // conversation that deployed it.
    placement: 'either',
    // One surface for each app on each host. The Manage page and its section
    // are where the reader is inside it.
    surfaceKey: (p) => serializeScopedId(p.slug, p.serverId),
    defaultWeight: 0.5,
    component: () => import('../../../components/app/AppSurface.svelte'),
  },
  review: {
    parse: (s) => {
      const [head, second, ...rest] = s.split('/')
      if (!head) return null
      // Parsing is canonicalising: a location always names its view, so a
      // round trip through the address bar cannot quietly change one.
      const params: RouteParams['review'] = {
        sourceTabId: head,
        view: second && isReviewView(second) ? second : 'diff',
      }
      // Checkout Changes is the default; a guide can keep its recorded base.
      const scopeSegment = rest[0]
      if (scopeSegment && scopeSegment !== 'branch') params.scope = parseDiffScope(scopeSegment)
      const filePath = optional(rest.slice(1).join('/'))
      if (filePath) params.filePath = filePath
      return params
    },
    serialize: (p) =>
      [
        p.sourceTabId,
        p.view ?? 'diff',
        p.scope ? serializeDiffScope(p.scope) : 'branch',
        p.filePath ?? '',
      ]
        .join('/')
        .replace(/\/+$/, ''),
    placement: 'surface',
    // One review surface per source conversation. The view, scope and file are
    // where the reader is inside it.
    surfaceKey: (p) => p.sourceTabId,
    defaultWeight: 0.6,
    component: () => import('../../../components/review/ReviewPane.svelte'),
  },
  prReview: {
    parse: (s) => {
      const [head, ...rest] = s.split('/')
      const { id: number, serverId } = parseScopedId(head)
      if (!/^\d+$/.test(number)) return null
      const cwd = optional(rest.join('/'))
      const params: RouteParams['prReview'] = {
        number: Number(number),
      }
      if (serverId) params.serverId = serverId
      if (cwd) params.cwd = cwd
      return params
    },
    // The title is display-only: it is superseded by the resolved review, so it
    // stays out of the URL rather than becoming a stale thing to keep in sync.
    serialize: (p) => [serializeScopedId(String(p.number), p.serverId), p.cwd]
      .filter((segment) => segment != null)
      .join('/'),
    placement: 'surface',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/pr-review/PrReviewRoutePane.svelte'),
    resolve: (params, ctx) => {
      const api = params.serverId ? serverConnections.apiFor(params.serverId) : ctx.api
      const scope = ctx.ipc(params.cwd)
      return repositoryOfContext(api, scope).then((repo) => api.prOpenReview({ repo, number: params.number })).then((target) => {
        const expected = params.expectedRepo
        if (
          expected &&
          (target.host.toLowerCase() !== expected.host.toLowerCase() ||
            target.owner.toLowerCase() !== expected.owner.toLowerCase() ||
            target.repo.toLowerCase() !== expected.repo.toLowerCase())
        ) {
          throw new Error(`This link belongs to ${expected.owner}/${expected.repo}, not ${target.owner}/${target.repo}`)
        }
        return target
      })
    },
  },
  prDiff: {
    parse: (s) => {
      const [head, ...rest] = s.split('/')
      const { id: number, serverId } = parseScopedId(head)
      if (!/^\d+$/.test(number)) return null
      const params: RouteParams['prDiff'] = { number: Number(number) }
      if (serverId) params.serverId = serverId
      const cwd = optional(rest.join('/'))
      if (cwd) params.cwd = cwd
      return params
    },
    serialize: (p) => [serializeScopedId(String(p.number), p.serverId), p.cwd ?? '']
      .join('/')
      .replace(/\/+$/, ''),
    placement: 'surface',
    defaultWeight: 0.5,
    component: () => import('../../../components/pr-review/PrDiffPane.svelte'),
  },
  files: {
    parse: (s) => {
      const [serverId, ...rest] = s.split('/')
      if (rest[0] === '@file') {
        const [, encodedCwd, marker, ...segments] = rest
        let cwd: string
        try { cwd = decodeURIComponent(encodedCwd ?? '') } catch { return null }
        const path = segments.join('/')
        if (!serverId || !cwd || !path || (marker !== '-' && !/^[1-9]\d*$/.test(marker ?? ''))) return null
        return marker === '-' ? { serverId, cwd, path } : { serverId, cwd, path, line: Number(marker) }
      }
      const cwd = rest.join('/')
      return serverId && cwd ? { serverId, cwd } : null
    },
    serialize: (p) => p.path
      ? `${p.serverId}/@file/${encodeURIComponent(p.cwd)}/${p.line ?? '-'}/${p.path}`
      : `${p.serverId}/${p.cwd}`,
    placement: 'surface',
    // A different line in the same file is the same surface.
    surfaceKey: (p) => [p.serverId, p.cwd, p.path ?? ''].join('/'),
    defaultWeight: 0.6,
    component: () => import('../../../components/files/FilesTreePane.svelte'),
  },
  subagent: {
    parse: (s) => {
      const [sessionSegment, segment, toolSegment] = s.split('/')
      if (!sessionSegment || !segment) return null
      const { id, serverId } = parseScopedId(sessionSegment)
      if (!id) return null
      const session = serverId ? { sessionId: id, serverId } : { sessionId: id }
      if (!toolSegment || segment !== 'tool') return { ...session, messageId: segment }
      try { return { ...session, toolId: decodeURIComponent(toolSegment) } } catch { return null }
    },
    serialize: (p) => `${serializeScopedId(p.sessionId, p.serverId)}/${p.toolId === undefined ? p.messageId : `tool/${encodeURIComponent(p.toolId)}`}`,
    placement: 'surface',
    defaultWeight: 0.6,
    component: () => import('../../../components/conversation/SubagentHostPane.svelte'),
  },
  browser: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      const params: RouteParams['browser'] = {}
      if (id) params.browserPageId = id
      if (serverId) params.serverId = serverId
      return params
    },
    serialize: (p) => serializeScopedId(p.browserPageId ?? '', p.serverId),
    placement: 'surface',
    // One browser surface per strip: its own page strip moves between pages.
    surfaceKey: () => '',
    defaultWeight: 0.5,
    component: () => import('../../../components/browser/BrowserPane.svelte'),
  },
  devices: {
    parse: (s) => {
      const [head, surfaceId] = s.split('/')
      const { id, serverId } = parseScopedId(head)
      const params: RouteParams['devices'] = {}
      if (id) params.sessionId = id
      if (serverId) params.serverId = serverId
      if (surfaceId) params.surfaceId = surfaceId
      return params
    },
    serialize: (p) => {
      const scoped = serializeScopedId(p.sessionId ?? '', p.serverId)
      return p.surfaceId ? `${scoped}/${p.surfaceId}` : scoped
    },
    placement: 'surface',
    // One first Devices surface per strip: a run started from inside it opens
    // it again. The user adds more from the strip; each has its own id.
    surfaceKey: (p) => p.surfaceId ?? '',
    defaultWeight: 0.4,
    component: () => import('../../../components/devices/DevicesPane.svelte'),
  },
  sessionRecord: {
    parse: (s) => {
      const [session, parent, linkedHost] = s.split('/')
      const { id, serverId } = parseScopedId(session)
      if (!id || !serverId) return null
      try {
        if (linkedHost && !parent) return { sessionId: id, serverId, linkedHostId: decodeURIComponent(linkedHost) }
        return parent ? { sessionId: id, serverId, viaParentId: decodeURIComponent(parent) } : { sessionId: id, serverId }
      } catch { return null }
    },
    serialize: (p) => serializeScopedId(p.sessionId, p.serverId) + (p.viaParentId
      ? `/${encodeURIComponent(p.viaParentId)}`
      : p.linkedHostId ? `//${encodeURIComponent(p.linkedHostId)}` : ''),
    // Read like a conversation: the destination from the sidebar, a surface
    // from inside a page.
    placement: 'either',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/session/record/SessionRecordPage.svelte'),
  },
}

function isRouteName(value: string): value is RouteName {
  return Object.prototype.hasOwnProperty.call(ROUTES, value)
}

export const ROUTE_NAMES = Object.keys(ROUTES).filter(isRouteName)

export function descriptorFor<K extends RouteName>(name: K): RouteDescriptor<K> {
  return ROUTES[name]
}

/** Same destination, same params — used to make navigation idempotent. */
export function sameRoute(a: RouteRef | null, b: RouteRef | null): boolean {
  if (a === b) return true
  if (!a || !b || a.name !== b.name) return false
  return serializeRef(a) === serializeRef(b)
}

export function serializeRef(ref: RouteRef): string {
  // SAFETY: A RouteRef couples each route name to the matching parameter type.
  const segment = (ROUTES[ref.name].serialize as (params: RouteParams[RouteName]) => string)(ref.params)
  return segment ? `${ref.name}/${segment}` : ref.name
}

/** Total: unparseable input yields null so the caller can drop one pane. */
export function parseRef(text: string): RouteRef | null {
  const slash = text.indexOf('/')
  const name = slash === -1 ? text : text.slice(0, slash)
  const segment = slash === -1 ? '' : text.slice(slash + 1)
  if (!isRouteName(name)) return null
  const params = ROUTES[name].parse(segment)
  // SAFETY: The selected descriptor parses the parameter type paired with name.
  return params ? ({ name, params } as RouteRef) : null
}

/** The subject a ref names, without its detail. Same key, same surface. */
export function surfaceKey(ref: RouteRef): string {
  // SAFETY: A RouteRef couples each route name to the matching parameter type.
  const key = ROUTES[ref.name].surfaceKey as ((params: RouteParams[RouteName]) => string) | undefined
  return key ? `${ref.name}/${key(ref.params)}` : serializeRef(ref)
}

/** The chat pool's own route: the leading pane's resting state. */
export const CHAT_ROUTE: RouteRef<'chat'> = { name: 'chat', params: {} }

export function chatRoute(sessionId?: string, serverId?: string): RouteRef<'chat'> {
  const params: RouteParams['chat'] = {}
  if (sessionId) params.sessionId = sessionId
  if (serverId) params.serverId = serverId
  return { name: 'chat', params }
}
