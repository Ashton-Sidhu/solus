import { workspaceLinkDeleteSchema, workspaceLinkSchema } from '@solus/contracts/solus-api'
import type { WorkspaceLink, WorkspaceLinkDelete, WorkspaceLinkTarget } from '@solus/contracts/solus-api'
import type { SessionRecord } from '@solus/contracts/types'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import type { Attribution } from '@solus/contracts/user'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import type { ShareManager } from '../../sharing/share-manager'
import { isApiMode } from '../../host/api-mode'
import { apiOrganization, apiScope, requireResource, requireScope, writerAttribution } from '../workspace/context'
import { parseIssueKey } from '@solus/contracts/task-sources'
import type { RecordScope } from '../../admission/principal'
import { linkTask, linkTaskSession, linkWorkingSessionPullRequest, unlinkTask, unlinkTaskSession } from '../tasks/task-attachments'
import { Work } from '../works/work'
import { automationHomeOf } from '../automations/automations-store'
import { getSessionRecord } from '../sessions/session-records'
import { linkSessionItem, unlinkSessionItem } from '../sessions/session-links'
import { linkSessionPullRequest, unlinkSessionPullRequest } from '../sessions/session-pull-requests'


type TargetKind = WorkspaceLinkTarget['kind']
type TargetOf<K extends TargetKind> = Extract<WorkspaceLinkTarget, { kind: K }>

interface LinkRequest<From, K extends TargetKind> {
  context: WorkspaceRequestContext
  shares: ShareManager
  from: From
  organizationId: string
  to: TargetOf<K>
  title?: string
  role?: 'working' | 'referenced'
  originSessionId?: string
  by: Attribution
}

interface LinkRule<From, K extends TargetKind> {
  check(request: LinkRequest<From, K>): Promise<void>
  put(request: LinkRequest<From, K>): Promise<void>
  delete(request: LinkRequest<From, K>): Promise<void>
}

interface TaskEnd {
  taskId: string
  scope: RecordScope
}

type TaskRules = { [K in 'work' | 'plan' | 'pr' | 'automation' | 'session']: LinkRule<TaskEnd, K> }
type SessionRules = { [K in 'work' | 'file' | 'automation' | 'pr']: LinkRule<SessionRecord, K> }

const sameOrganization = () => new SolusApiError(400, 'INVALID_REQUEST', 'Both ends of a link belong to one organization.')

function pullRequestOf(url: string): { repository: string; number: number; url: string } {
  const identity = pullRequestIdentityOf(url)
  if (!identity) throw new SolusApiError(400, 'INVALID_REQUEST', 'The URL does not name a pull request.')
  return identity
}

type Checked = Pick<LinkRequest<unknown, TargetKind>, 'context' | 'shares' | 'organizationId'>

async function readableWork(request: Checked, workId: string, verb: 'read' | 'edit'): Promise<void> {
  await requireResource(request.shares, request.context, { kind: 'work', id: workId }, verb)
  if (!await Work.find(request.organizationId, workId)) throw sameOrganization()
}

async function readableSession(request: Checked, sessionId: string): Promise<void> {
  await requireResource(request.shares, request.context, { kind: 'session', id: sessionId }, 'read')
  if (!await getSessionRecord(request.organizationId, sessionId)) throw sameOrganization()
}

async function readableAutomation(request: Checked, automation: TargetOf<'automation'>): Promise<void> {
  const home = isApiMode() ? null : automationHomeOf(automation.id)
  if (!home) {
    if (!automation.hostId) throw new SolusApiError(404, 'NOT_FOUND', 'Automation not found.')
    return
  }
  await requireResource(request.shares, request.context, { kind: 'automation', id: automation.id }, 'read')
  if (home.organizationId !== request.organizationId) throw sameOrganization()
}

function sessionHostOf(request: Pick<LinkRequest<SessionRecord, TargetKind>, 'context' | 'from'>, named: string | undefined): string {
  const hostId = named ?? request.from.runnerHostId ?? (request.context.home.kind === 'local' ? request.context.home.hostId : null)
  if (!hostId) throw new SolusApiError(400, 'INVALID_REQUEST', 'Name the host that holds the target.')
  if (request.from.runnerHostId && hostId !== request.from.runnerHostId) throw new SolusApiError(400, 'INVALID_REQUEST', 'The target must belong to the session\'s execution host.')
  return hostId
}

const TASK_RULES: TaskRules = {
  work: {
    check: request => readableWork(request, request.to.id, 'read'),
    put: ({ from, organizationId, to, title, originSessionId, by }) => linkTask(organizationId, from.taskId, { kind: 'work', targetKey: to.id, title, originSessionId }, by),
    delete: ({ from, to, by }) => unlinkTask(from.scope, from.taskId, 'work', to.id, '', by),
  },
  plan: {
    check: request => readableSession(request, request.to.sessionId),
    put: ({ from, organizationId, to, title, originSessionId, by }) => linkTask(organizationId, from.taskId, { kind: 'plan', targetScope: to.sessionId, targetKey: to.planId, title, originSessionId }, by),
    delete: ({ from, to, by }) => unlinkTask(from.scope, from.taskId, 'plan', to.planId, to.sessionId, by),
  },
  pr: {
    check: async ({ to }) => { pullRequestOf(to.url) },
    put: async ({ from, organizationId, to, title, originSessionId, by }) => {
      const identity = pullRequestOf(to.url)
      if (originSessionId && await linkWorkingSessionPullRequest(from.scope, from.taskId, originSessionId, { url: identity.url, title }, by)) return
      await linkTask(organizationId, from.taskId, { kind: 'pr', targetScope: identity.repository, targetKey: String(identity.number), title, url: identity.url, originSessionId }, by)
    },
    delete: async ({ from, to, by }) => {
      const identity = pullRequestOf(to.url)
      await unlinkTask(from.scope, from.taskId, 'pr', String(identity.number), identity.repository, by)
    },
  },
  automation: {
    check: request => readableAutomation(request, request.to),
    put: ({ from, organizationId, to, title, originSessionId, by }) => linkTask(organizationId, from.taskId, { kind: 'automation', targetKey: to.id, title, originSessionId }, by),
    delete: ({ from, to, by }) => unlinkTask(from.scope, from.taskId, 'automation', to.id, '', by),
  },
  session: {
    check: request => readableSession(request, request.to.id),
    put: ({ from, organizationId, to, role, by }) => linkTaskSession(organizationId, from.taskId, to.id, role ?? 'working', { startedBy: by }),
    delete: ({ from, to, by }) => unlinkTaskSession(from.scope, from.taskId, to.id, by),
  },
}

const SESSION_RULES: SessionRules = {
  work: {
    check: request => readableWork(request, request.to.id, 'edit'),
    put: ({ from, to, title, by }) => linkSessionItem(from.sessionId, { target: { kind: 'work', targetId: to.id }, title }, by),
    delete: ({ from, to }) => unlinkSessionItem(from.sessionId, { kind: 'work', targetId: to.id }),
  },
  file: {
    check: async request => { sessionHostOf(request, request.to.hostId) },
    put: request => linkSessionItem(request.from.sessionId, { target: { kind: 'file', path: request.to.path, hostId: sessionHostOf(request, request.to.hostId) }, title: request.title }, request.by),
    delete: request => unlinkSessionItem(request.from.sessionId, { kind: 'file', path: request.to.path, hostId: sessionHostOf(request, request.to.hostId) }),
  },
  automation: {
    check: async request => { sessionHostOf(request, request.to.hostId); await readableAutomation(request, request.to) },
    put: request => linkSessionItem(request.from.sessionId, { target: { kind: 'automation', targetId: request.to.id, hostId: sessionHostOf(request, request.to.hostId) }, title: request.title }, request.by),
    delete: request => unlinkSessionItem(request.from.sessionId, { kind: 'automation', targetId: request.to.id, hostId: sessionHostOf(request, request.to.hostId) }),
  },
  pr: {
    check: async ({ to }) => { pullRequestOf(to.url) },
    put: async ({ context, from, to, title, by }) => {
      await linkSessionPullRequest(from.sessionId, { url: pullRequestOf(to.url).url, title, source: context.actingAgent ? 'agent' : 'manual', by })
    },
    delete: async ({ from, to, by, organizationId }) => {
      const identity = pullRequestOf(to.url)
      await unlinkSessionPullRequest(from.sessionId, identity.repository, identity.number, { url: identity.url, by, organizationId })
    },
  },
}

function ruleOf<From>(rules: { [K in TargetKind]?: LinkRule<From, K> }, fromKind: 'issue' | 'session', kind: TargetKind): LinkRule<From, TargetKind> {
  const rule = rules[kind]
  if (!rule) throw new SolusApiError(400, 'INVALID_REQUEST', `A ${fromKind} cannot link a ${kind}.`)
  return rule as LinkRule<From, TargetKind>
}

export class LinkApiOperations {
  constructor(private readonly shares: ShareManager) {}

  async put(context: WorkspaceRequestContext, input: WorkspaceLink): Promise<void> {
    input = workspaceLinkSchema.parse(input)
    await this.apply(context, input, 'put')
  }

  async delete(context: WorkspaceRequestContext, input: WorkspaceLinkDelete): Promise<void> {
    input = workspaceLinkDeleteSchema.parse(input)
    await this.apply(context, input, 'delete')
  }

  private async apply(context: WorkspaceRequestContext, input: WorkspaceLink, verb: 'put' | 'delete'): Promise<void> {
    const { from, to } = input
    requireScope(context, from.kind === 'issue' ? 'issues:write' : 'sessions:write')
    if (from.kind === 'session') await requireResource(this.shares, context, { kind: 'session', id: from.id }, 'edit')
    if (input.originSessionId) await requireResource(this.shares, context, { kind: 'session', id: input.originSessionId }, 'edit')
    const by = writerAttribution(context, input.originSessionId ?? (from.kind === 'session' ? from.id : undefined))
    const shared = { context, shares: this.shares, to, title: input.title, role: input.role, originSessionId: input.originSessionId, by }
    if (from.kind === 'issue') {
      if (!parseIssueKey(from.id)) throw new SolusApiError(404, 'NOT_FOUND', 'Resource not found.')
      const rule = ruleOf<TaskEnd>(TASK_RULES, 'issue', to.kind)
      const request = { ...shared, from: { taskId: from.id, scope: apiScope(context) }, organizationId: apiOrganization(context) }
      if (verb === 'put') await rule.check(request)
      await rule[verb](request)
      return
    }
    const session = await getSessionRecord(apiScope(context), from.id)
    if (!session) throw new SolusApiError(404, 'NOT_FOUND', 'Resource not found.')
    const rule = ruleOf<SessionRecord>(SESSION_RULES, 'session', to.kind)
    const request = { ...shared, from: session, organizationId: session.organizationId }
    if (verb === 'put') await rule.check(request)
    await rule[verb](request)
  }
}
