import type { Component } from 'svelte'
import type { DiffScope } from '@solus/contracts/types'
import type { PrReviewTarget } from '@solus/contracts/providers'
import type { ReviewGuideTarget } from '@solus/contracts/review'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { repositoryOfContext } from '../../prs/project-prs.svelte'

const MCP_PROJECT_SCOPE = 'project:'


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
  | 'projects'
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

export type ReviewView = 'map' | 'guide' | 'lens' | 'diff'

const REVIEW_VIEWS: ReadonlySet<string> = new Set<ReviewView>(['map', 'guide', 'lens', 'diff'])

function isReviewView(value: string): value is ReviewView {
  return REVIEW_VIEWS.has(value)
}

export const APP_MANAGE_SECTIONS = [
  'overview', 'activity', 'workflows', 'sessions', 'schedules', 'webhooks',
  'signals', 'operations', 'versions', 'deployment', 'secrets', 'config', 'files',
] as const
export type AppManageSection = (typeof APP_MANAGE_SECTIONS)[number]

function isAppManageSection(value: string): value is AppManageSection {
  return APP_MANAGE_SECTIONS.some((section) => section === value)
}

export type InsightsView = 'tools' | 'cost'

export interface RouteParams {
  chat: { sessionId?: string; serverId?: string }
  draft: { draftId: string }
  tasks: Record<string, never>
  task: { taskId: string; serverId?: string }
  prs: { projectPath?: string }
  insights: { view?: InsightsView; traceId?: string; spanId?: string; sessionId?: string; organizationId?: string; hostId?: string }
  reviewMode: Record<string, never>
  settings: { tab?: SettingsTab; projectCwd?: string; webhooks?: string; project?: string; host?: string }
  folio: { tab?: 'apps' }
  automations: { automationId?: string }
  projects: { projectId?: string }
  notifications: Record<string, never>
  plan: { planId: string | null; serverId?: string }
  work: { workId: string; serverId?: string }
  automation: { automationId: string | null; serverId?: string }
  goal: { sessionId: string; serverId?: string }
  artifacts: { sessionId: string; serverId?: string }
  app: { slug: string; serverId?: string; view?: 'manage'; section?: AppManageSection; route?: string }
  review: {
    sourceTabId: string
    view?: ReviewView
    scope?: DiffScope
    filePath?: string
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
    expectedRepo?: { host: string; owner: string; repo: string }
  }
  prDiff: { number: number; cwd?: string; serverId?: string }
  files: { serverId: string; sessionId?: string; cwd: string; path?: string; line?: number }
  subagent: { sessionId: string; serverId?: string } &
    ({ messageId: string; toolId?: never } | { toolId: string; messageId?: never })
  browser: { browserPageId?: string; serverId?: string }
  devices: { sessionId?: string; serverId?: string; surfaceId?: string }
  sessionRecord: { sessionId: string; serverId: string; viaParentId?: string; linkedHostId?: string }
}

export type RouteName = keyof RouteParams

export type RouteRef<K extends RouteName = RouteName> = K extends RouteName
  ? { name: K; params: RouteParams[K] }
  : never

export type Placement = 'destination' | 'surface' | 'either'

export interface RouteDescriptor<K extends RouteName> {
  parse: (segment: string) => RouteParams[K] | null
  serialize: (params: RouteParams[K]) => string
  placement: Placement
  surfaceKey?: (params: RouteParams[K]) => string
  ownsTitlebarChrome?: boolean
  keepAlive?: boolean
  defaultWeight?: number
  component?: () => Promise<{ default: Component<any> }>
  resolve?: (params: RouteParams[K], ctx: RouteResolveContext) => Promise<PrReviewTarget>
}

export interface RouteResolveContext {
  api: HostApi
  ipc: (cwd?: string) => import('@solus/contracts/types').IpcContext
}

type RouteTable = { [K in RouteName]: RouteDescriptor<K> }

const optional = (value: string): string | undefined => value || undefined

function serializeScopedId(id: string, serverId?: string): string {
  return serverId ? `${id}~${serverId}` : id
}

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
    keepAlive: true,
  },
  draft: {
    parse: (s) => (s ? { draftId: s } : null),
    serialize: (p) => p.draftId,
    placement: 'either',
  },
  tasks: {
    parse: () => ({}),
    serialize: () => '',
    placement: 'destination',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/tasks/TasksPage.svelte'),
  },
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
    ownsTitlebarChrome: true,
    component: () => import('../../../components/prs/PrsPage.svelte'),
  },
  insights: {
    parse: (s) => {
      if (!s) return {}
      const [traceId, spanId, ...rest] = s.split('/')
      if (!traceId) return {}
      if (traceId === 'session') return spanId ? { sessionId: spanId } : {}
      if (traceId === 'view') return spanId === 'tools' || spanId === 'cost' ? { view: spanId } : {}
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
            : p.view
              ? `view/${p.view}`
              : '',
    placement: 'either',
    surfaceKey: () => 'insights',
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
      if (settingsTab === 'mcp' && rest?.startsWith(MCP_PROJECT_SCOPE)) return { tab: settingsTab, project: rest.slice(MCP_PROJECT_SCOPE.length) }
      if (settingsTab === 'sharing' || settingsTab === 'cloud') return rest ? { tab: settingsTab, host: rest } : { tab: settingsTab }
      return {
        tab: settingsTab,
        projectCwd: rest,
      }
    },
    serialize: (p) => {
      if (p.tab === 'webhooks') return p.webhooks ? `webhooks/${p.webhooks}` : 'webhooks'
      if (p.tab === 'mcp' && p.project) return `mcp/${MCP_PROJECT_SCOPE}${p.project}`
      if (p.tab === 'sharing' || p.tab === 'cloud') return p.host ? `${p.tab}/${p.host}` : p.tab
      return p.projectCwd ? `${p.tab === 'projects' ? 'providers' : p.tab ?? 'providers'}/${p.projectCwd}` : p.tab === 'projects' ? 'providers' : p.tab ?? ''
    },
    placement: 'destination',
    component: () => import('../../../components/settings/SettingsDialog.svelte'),
  },
  folio: {
    parse: (s) => (s === 'apps' ? { tab: 'apps' } : {}),
    serialize: (p) => p.tab ?? '',
    placement: 'destination',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/workspace/WorkspacePage.svelte'),
  },
  automations: {
    parse: (s) => ({ automationId: optional(s) }),
    serialize: (p) => p.automationId ?? '',
    placement: 'destination',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/automations/AutomationsPage.svelte'),
  },
  projects: {
    parse: (s) => ({ projectId: optional(s) }),
    serialize: (p) => p.projectId ?? '',
    placement: 'destination',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/projects/ProjectsPage.svelte'),
  },
  notifications: {
    parse: () => ({}),
    serialize: () => '',
    placement: 'destination',
    ownsTitlebarChrome: true,
    component: () => import('../../../components/notifications/NotificationsPage.svelte'),
  },
  plan: {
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
  },
  artifacts: {
    parse: (s) => {
      const { id, serverId } = parseScopedId(s)
      if (!id) return null
      return serverId ? { sessionId: id, serverId } : { sessionId: id }
    },
    serialize: (p) => serializeScopedId(p.sessionId, p.serverId),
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
        else if (section === 'source') params.section = 'overview'
      } else if (view === 'at' && section) {
        try { params.route = decodeURIComponent(section) } catch { return params }
      }
      return params
    },
    serialize: (p) =>
      [
        serializeScopedId(p.slug, p.serverId),
        ...(p.view === 'manage'
          ? ['manage', ...(p.section ? [p.section] : [])]
          : p.route ? ['at', encodeURIComponent(p.route).replaceAll('!', '%21')] : []),
      ].join('/'),
    placement: 'either',
    surfaceKey: (p) => serializeScopedId(p.slug, p.serverId),
    defaultWeight: 0.5,
    component: () => import('../../../components/app/AppSurface.svelte'),
  },
  review: {
    parse: (s) => {
      const [head, second, ...rest] = s.split('/')
      if (!head) return null
      const params: RouteParams['review'] = {
        sourceTabId: head,
        view: second && isReviewView(second) ? second : 'diff',
      }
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
      let owner: Pick<RouteParams['files'], 'sessionId'> = {}
      if (rest[0] === '@session') {
        if (!rest[1]) return null
        try { owner = { sessionId: decodeURIComponent(rest[1]) } } catch { return null }
        rest.splice(0, 2)
      }
      if (rest[0] === '@file') {
        const [, encodedCwd, marker, ...segments] = rest
        let cwd: string
        try { cwd = decodeURIComponent(encodedCwd ?? '') } catch { return null }
        const path = segments.join('/')
        if (!serverId || !cwd || !path || (marker !== '-' && !/^[1-9]\d*$/.test(marker ?? ''))) return null
        return { serverId, ...owner, cwd, path, ...(marker !== '-' && { line: Number(marker) }) }
      }
      const cwd = rest.join('/')
      return serverId && cwd ? { serverId, ...owner, cwd } : null
    },
    serialize: (p) => {
      const owner = p.sessionId ? `${p.serverId}/@session/${encodeURIComponent(p.sessionId)}` : p.serverId
      return p.path
        ? `${owner}/@file/${encodeURIComponent(p.cwd)}/${p.line ?? '-'}/${p.path}`
        : `${owner}/${p.cwd}`
    },
    placement: 'surface',
    surfaceKey: (p) => JSON.stringify([p.serverId, p.sessionId, p.cwd, p.path]),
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
    surfaceKey: (p) => p.browserPageId ? serializeScopedId(p.browserPageId, p.serverId) : '',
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

export function sameRoute(a: RouteRef | null, b: RouteRef | null): boolean {
  if (a === b) return true
  if (!a || !b || a.name !== b.name) return false
  return serializeRef(a) === serializeRef(b)
}

export function serializeRef(ref: RouteRef): string {
  const segment = (ROUTES[ref.name].serialize as (params: RouteParams[RouteName]) => string)(ref.params)
  return segment ? `${ref.name}/${segment}` : ref.name
}

export function parseRef(text: string): RouteRef | null {
  const slash = text.indexOf('/')
  const name = slash === -1 ? text : text.slice(0, slash)
  const segment = slash === -1 ? '' : text.slice(slash + 1)
  if (!isRouteName(name)) return null
  const params = ROUTES[name].parse(segment)
  return params ? ({ name, params } as RouteRef) : null
}

export function surfaceKey(ref: RouteRef): string {
  const key = ROUTES[ref.name].surfaceKey as ((params: RouteParams[RouteName]) => string) | undefined
  return key ? `${ref.name}/${key(ref.params)}` : serializeRef(ref)
}

export const CHAT_ROUTE: RouteRef<'chat'> = { name: 'chat', params: {} }

export function chatRoute(sessionId?: string, serverId?: string): RouteRef<'chat'> {
  const params: RouteParams['chat'] = {}
  if (sessionId) params.sessionId = sessionId
  if (serverId) params.serverId = serverId
  return { name: 'chat', params }
}
