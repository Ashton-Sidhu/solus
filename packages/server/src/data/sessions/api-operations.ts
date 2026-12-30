import { exactSessionLinks } from './search-links'
import { readSessionExecutions } from './session-executions'
import { readOwnSessionArtifacts } from './session-artifacts'
import { session as sessionTable } from './schema'
import { sessionRepositories } from './schema'
import { sessionRepositoryFacts, type SessionRepositoryRow } from './session-repositories'
import { workspaceSessionQuerySchema, workspaceSessionSearchQuerySchema, workspacePageQuerySchema } from '@solus/contracts/solus-api'
import { trimTrailingSeparators } from '@solus/contracts/host-path'
import { cutText } from '@solus/contracts/text-cut'
import { SNIPPET_HIT_CLOSE, SNIPPET_HIT_OPEN } from '@solus/contracts/search-snippet'
import { SearchQuery } from '@solus/contracts/search-query'
import { isAnyOrganization, isHostOwner, runnerPrincipalFor, type RecordScope } from '../../admission/principal'
import { keyForReader } from '../../host/host-user'
import { sql, type SQL } from 'drizzle-orm'
import { encodePathAsFolder, isSolusWorktreePath, SOLUS_WORKTREE_ENCODED_MARKER, worktreeProjectRoot, type SessionRecord } from '@solus/contracts/types'
import { SESSION_TREE_MAX, workspaceAdmitSessionSchema, workspaceSessionGetQuerySchema, workspaceUpdateSessionSchema } from '@solus/contracts/solus-api'
import { apiSessionExecution, apiSessionIssue, apiSessionPullRequest, apiSessionState, apiSessionView, apiTime, linkIdOf } from '@solus/contracts/solus-api/records'
import type { WorkspaceAdmitSession, WorkspaceLinkEnds, WorkspacePageQuery, WorkspaceSession, WorkspaceSessionAdmission, WorkspaceSessionGetQuery, WorkspaceSessionLink, WorkspaceSessionLinkPage, WorkspaceSessionPage, WorkspaceSessionQuery, WorkspaceSessionSearchHit, WorkspaceSessionSearchMatch, WorkspaceSessionSearchPage, WorkspaceSessionSearchQuery, WorkspaceSessionTurn, WorkspaceTranscriptPage, WorkspaceUpdateSession } from '@solus/contracts/solus-api'
import { standingAllows } from '@solus/contracts/permissions'
import type { WorkspaceSessionCompletion, WorkspaceSessionListAction, WorkspaceSessionListResult } from '@solus/contracts/solus-api'
import type { SessionSearchTarget } from '@solus/contracts/session-search'
import type { SessionArtifact } from '@solus/contracts/session-artifacts'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import { getDatabase, type Db } from '../../db/database'
import { searchIndexFor } from '../../db/search-index'
import { matchSessionIndex, pageSessionMatches } from '../../db/session-search'
import { isApiMode } from '../../host/api-mode'
import { SolusApiError } from '../../admission/workspace-error'
import type { ShareManager } from '../../sharing/share-manager'
import { scopeClause } from '../scope'
import { apiScope, requireResource, requireScope } from '../workspace/context'
import { offsetPageOf, pageOf, readCursor, readOffset, seekClause } from '../workspace/page'
import { workspaceResourceVisibility } from '../tasks/resource-visibility'
import { readSessionIssues } from '../tasks/task-sessions'
import { getSessionRecord, moveSessionToOrganization, readSessionListPage, readSessionMetadataPage, sessionRecordsIndexing, upsertSessionRecord, type SessionPageReader } from './session-records'
import { earlierSessionProviders } from './session-lineage'
import { readApiTranscript } from './api-transcript'
import { personMirrorScope, personOfMirrorScope, readerMirrorScope } from './mirror-scope'
import { readTurnDiff } from './turn-diffs'
import type { SessionTurnDiff } from '@solus/contracts/session-repositories'
import { movePersonalSession } from './session-move'
import { admitSession, SessionAdmissionConflict, type SessionAdmission } from './session-identity'
import { onSessionPullRequestsChanged, readSessionPullRequests, readSessionPullRequestStates } from './session-pull-requests'
import { asyncQuestionStore } from './async-questions'
import { changeSessionStates, isHostCopy } from './session-lifecycle'
import { recordSessionPrompt, SessionViewer, sessionViewFor, changeSessionViews, type SessionViewTarget } from './session-states'
import { personalResourceState } from '../personal-state/schema'
import { actorFor, ownerKeyOf } from '../../admission/actor'
import { authorize } from '../../admission/access-policy'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'

let pullRequestNamesByScope = new WeakMap<Db, Map<string, Promise<Map<string, string>>>>()
onSessionPullRequestsChanged(() => { pullRequestNamesByScope = new WeakMap() })

function pullRequestNames(scope: RecordScope): Promise<Map<string, string>> {
  const db = getDatabase()
  let byScope = pullRequestNamesByScope.get(db)
  if (!byScope) pullRequestNamesByScope.set(db, byScope = new Map())
  const key = isAnyOrganization(scope) ? '' : scope
  let names = byScope.get(key)
  if (!names) {
    names = readSessionPullRequests(scope).then((bySession) =>
      new Map(Object.entries(bySession).map(([sessionId, links]) => [sessionId, links.map(link => `#${link.number} ${link.title}`).join('\n')])))
    byScope.set(key, names)
    names.catch(() => byScope.delete(key))
  }
  return names
}

const READABLE_CHUNK = 500

type SearchRequest = Omit<ReturnType<typeof workspaceSessionSearchQuerySchema.parse>, 'cursor'> & { offset: number }
const SEARCHABLE_SESSION = sql`session_records.parent_session_id IS NULL AND session_records.delegation_exchange_id IS NULL`
interface SessionHits { sessionId: string; matches: WorkspaceSessionSearchMatch[]; rank: number; reason?: WorkspaceSessionSearchHit['reason'] }
interface HitsPage { hits: SessionHits[]; total: number }

const SESSION_SEARCH_PAGE_MAX = 50
const SESSION_NAME_LIMIT = 500

function withinNameLimit(text: string | null): string | null {
  if (text === null || text.length <= SESSION_NAME_LIMIT) return text
  return `${cutText(text, SESSION_NAME_LIMIT - 1)}…`
}

function searchTarget(target: SessionSearchTarget | undefined): WorkspaceSessionSearchMatch['target'] {
  return target && { ...target, timestamp: apiTime(target.timestamp) }
}

function pullRequestState({ missing, snapshot }: SessionPullRequestLink): WorkspaceSessionLink['state'] {
  if (missing) return 'missing'
  if (!snapshot) return 'unknown'
  return snapshot.draft && snapshot.state === 'open' ? 'draft' : snapshot.state
}

function sessionLinkOf(sessionId: string, item: SessionArtifact): WorkspaceSessionLink | null {
  const session = { kind: 'session', id: sessionId } as const
  const link = (ends: WorkspaceLinkEnds, facts: Omit<WorkspaceSessionLink, 'id' | 'from' | 'to'>) => ({ id: linkIdOf(ends), ...ends, ...facts })
  switch (item.kind) {
    case 'app': return null
    case 'pull-request': return link({ from: session, to: { kind: 'pr', url: item.link.url } }, {
      title: item.link.snapshot?.title || item.link.title || '', state: pullRequestState(item.link), source: item.link.source,
    })
    case 'issue': return link({ from: { kind: 'issue', id: item.link.issueId }, to: session }, {
      title: item.link.title, state: item.link.category ?? 'unknown', source: item.link.source, reference: item.link.reference, url: item.link.url ?? undefined,
    })
    case 'work': return link({ from: session, to: { kind: 'work', id: item.workId } }, { title: item.title })
    case 'automation': return link({ from: session, to: { kind: 'automation', id: item.automationId, hostId: item.hostId } }, { title: item.title })
    default: return link({ from: session, to: { kind: 'file', path: item.path, hostId: item.hostId } }, { title: item.title })
  }
}

export class SessionApiOperations {
  constructor(private readonly shares: ShareManager) {}

  private async records(context: WorkspaceRequestContext, records: SessionRecord[], include: WorkspaceSessionGetQuery['include'] = undefined, scope: RecordScope = apiScope(context)): Promise<WorkspaceSession[]> {
    const isPersonal = !isAnyOrganization(scope) && personOfMirrorScope(scope) !== null
    const cloudScopeOf = (record: SessionRecord) => isPersonal ? record.organizationId : `organization:${record.organizationId}`
    const sessionIds = records.map(session => session.sessionId)
    const cloudScopes = [...new Set(records.map(cloudScopeOf))]
    const [executions, links, issues, access, repositoryRows] = await Promise.all([
      readSessionExecutions(scope, sessionIds),
      readSessionPullRequestStates(scope, sessionIds, include?.includes('dismissedPullRequests') ?? false),
      readSessionIssues(scope, sessionIds),
      this.shares.accessOf(context.principal, 'session', sessionIds),
      records.length
        ? getDatabase().all<SessionRepositoryRow>(sql`SELECT * FROM ${sessionRepositories} WHERE cloud_scope IN (${sql.join(cloudScopes.map(scope => sql`${scope}`), sql`, `)}) AND session_id IN (${sql.join(records.map(record => sql`${record.sessionId}`), sql`, `)})`)
        : Promise.resolve([]),
    ])
    const isOwnerReading = isHostOwner(context.principal)
    const asking = isApiMode() ? new Set<string>() : asyncQuestionStore.sessionsWithPending(sessionIds)
    const repositoryByKey = new Map(repositoryRows.map(row => [`${row.cloud_scope}\0${row.session_id}`, row]))
    return records.map(session => {
      const pullRequests = links.get(session.sessionId)
      const execution = executions.get(session.sessionId)?.execution
      const repository = repositoryByKey.get(`${cloudScopeOf(session)}\0${session.sessionId}`)
      const item: WorkspaceSession = {
        id: session.sessionId, home: context.home, organizationId: isPersonal || session.organizationId === 'local' ? null : session.organizationId,
        ownerKey: keyForReader(session.ownerKey, isOwnerReading), role: isPersonal ? 'owner' : access.get(session.sessionId)?.role ?? 'none', version: String(session.lastActivityAt),
        createdAt: apiTime(session.createdAt), updatedAt: apiTime(session.lastActivityAt),
        provider: session.provider, title: withinNameLimit(session.title), customTitle: withinNameLimit(session.customTitle),
        projectPath: session.projectPath, projectRemote: session.projectRemote, runnerHostId: session.runnerHostId,
        execution: execution && apiSessionExecution(execution),
        status: session.status, model: session.model, reasoningEffort: session.reasoningEffort ?? null,
        parentSessionId: session.parentSessionId, rootSessionId: session.rootSessionId,
        publication: session.publication, size: session.size,
        cwd: session.cwd, slug: withinNameLimit(session.slug), isWorktree: session.isWorktree, branch: session.branch, projectRoot: session.projectRoot,
        delegation: session.delegation && { ...session.delegation, createdAt: apiTime(session.delegation.createdAt) },
        place: session.place, startedBy: session.startedBy,
        projectId: session.projectId, attachedFolders: session.attachedFolders,
        state: session.state ? apiSessionState(session.state) : null,
        view: apiSessionView(sessionViewFor(session.view, execution)),
        listed: session.listed ?? true,
        pullRequests: pullRequests?.items.map(apiSessionPullRequest) ?? [],
        ...(pullRequests?.dismissed && { dismissedPullRequests: pullRequests.dismissed }),
        issues: issues.get(session.sessionId)?.map(apiSessionIssue) ?? [],
      }
      if (include?.includes('earlierProviders') && !isApiMode()) {
        const earlier = earlierSessionProviders(session.sessionId, session.provider)
        if (earlier) item.earlierProviders = earlier
      }
      if (repository) Object.assign(item, sessionRepositoryFacts(repository))
      if (session.sharedBy !== undefined && session.grantedAt !== undefined) {
        item.sharedBy = keyForReader(session.sharedBy, isOwnerReading)
        item.grantedAt = apiTime(session.grantedAt)
      }
      if (asking.has(session.sessionId)) item.hasPendingQuestion = true
      return item
    })
  }

  private reader(context: WorkspaceRequestContext): SessionPageReader {
    const { principal } = context
    return { personKey: ownerKeyOf(actorFor(principal)), teamIds: principal.kind === 'org-member' ? principal.teamIds : [], now: Date.now() }
  }

  private async readOne(context: WorkspaceRequestContext, sessionId: string, include?: WorkspaceSessionGetQuery['include']): Promise<WorkspaceSession> {
    const [record] = await readSessionMetadataPage(sql.join([...this.visible(context), sql`session_records.session_id = ${sessionId}`], sql` AND `), 1, 'created_at', this.reader(context))
    if (!record) throw new SolusApiError(404, 'not_found', 'Resource not found.')
    return (await this.records(context, [record], include))[0]
  }

  private personKey(context: WorkspaceRequestContext): string {
    const personKey = ownerKeyOf(actorFor(context.principal))
    if (!personKey) throw new SolusApiError(403, 'forbidden', 'A view of a session belongs to a person, and this credential acts for none.')
    return personKey
  }

  private async requireHome(context: WorkspaceRequestContext, sessionId: string): Promise<void> {
    const { principal } = context
    const personalCopies = isApiMode() && principal.kind === 'org-member' ? personMirrorScope(principal.userId) : ''
    const row = await getDatabase().get<{ is_copy: number }>(sql`
      SELECT CASE WHEN ${isHostCopy()} THEN 1 ELSE 0 END AS is_copy FROM ${sessionTable}
      WHERE session_records.session_id = ${sessionId}
        AND ((${sql.join(this.visible(context), sql` AND `)}) OR session_records.organization_id = ${personalCopies})
    `)
    if (!row) throw new SolusApiError(404, 'not_found', 'Resource not found.')
    if (Number(row.is_copy) === 1) throw new SolusApiError(409, 'conflict', 'This is a copy of a session that runs on another host. Make this change on that host.')
  }

  async admitTurn(context: WorkspaceRequestContext, sessionId: string, turn: WorkspaceSessionTurn): Promise<void> {
    requireScope(context, 'sessions:admit')
    if (!context.delegation) throw new SolusApiError(403, 'forbidden', 'Only a host acting for a person reports a turn.')
    await this.requireHome(context, sessionId)
    await requireResource(this.shares, context, { kind: 'session', id: sessionId }, 'edit')
    await recordSessionPrompt(sessionId, this.personKey(context), { followsEndedPullRequest: turn.wake === 'pull-request-ended' })
  }

  async changeList(context: WorkspaceRequestContext, input: WorkspaceSessionListAction): Promise<WorkspaceSessionListResult> {
    requireScope(context, 'sessions:read')
    requireScope(context, 'sessions:write')
    const personKey = this.personKey(context)
    return getDatabase().transaction(async () => {
      const access = await this.shares.accessOf(context.principal, 'session', input.sessionIds)
      const roots = new Map<string, boolean>()
      for (const [id, standing] of access) {
        if (standingAllows(standing, 'read')) roots.set(id, standingAllows(standing, 'edit'))
      }
      if (!roots.size) return { items: [] }
      if (input.action === 'complete') return this.completeGroups(context, personKey, [...roots.keys()], input.completedRemoteIds ?? [])
      const rows = await getDatabase().all<{ session_id: string; organization_id: string }>(sql`
        SELECT session_id, organization_id FROM ${sessionTable}
        WHERE session_id IN (${sql.join([...roots.keys()].map(id => sql`${id}`), sql`, `)})
          AND started_at IS NOT NULL AND NOT ${isHostCopy()} AND ${sql.join(this.visible(context), sql` AND `)}
      `)
      const targets = rows.map(row => ({
        sessionId: row.session_id, organizationId: row.organization_id, canEdit: roots.get(row.session_id) === true,
      }))
      const changes = await changeSessionViews(personKey, targets, apiScope(context), input)
      return { items: changes.map(({ sessionId, state, view }) => ({
        sessionId, view: apiSessionView(view), state: state ? apiSessionState(state) : undefined,
      })) }
    })
  }

  private async completeGroups(context: WorkspaceRequestContext, personKey: string, roots: string[], completedRemoteIds: string[]): Promise<WorkspaceSessionListResult> {
    const rows = await this.sessionTrees(context, personKey, roots)
    const groups = Map.groupBy(rows, row => row.root_id)
    const targets = new Map<string, SessionViewTarget>()
    const done = new Set(completedRemoteIds)
    const items: WorkspaceSessionListResult['items'] = []
    const localTrees = new Map<string, string[]>()
    for (const [rootId, group] of groups) {
      const remote: WorkspaceSessionCompletion['remote'] = []
      const local: SessionViewTarget[] = []
      for (const row of group) {
        if (row.session_id !== rootId && context.home.kind === 'local' && row.runner_host_id && row.runner_host_id !== context.home.hostId) {
          if (!done.has(row.session_id)) remote.push({
            sessionId: row.session_id, runnerHostId: row.runner_host_id, organizationId: row.organization_id, publication: row.publication,
          })
        } else if (row.session_id === rootId || row.settled_at === null) {
          local.push({ sessionId: row.session_id, organizationId: row.organization_id, canEdit: false })
        }
      }
      if (remote.length) {
        items.push({ sessionId: rootId, completion: { remote, completed: [] } })
        continue
      }
      for (const target of local) targets.set(target.sessionId, target)
      localTrees.set(rootId, local.map(target => target.sessionId))
    }
    const results = await changeSessionViews(personKey, [...targets.values()], apiScope(context), { action: 'complete', sessionIds: roots })
    const views = new Map(results.map(result => [result.sessionId, apiSessionView(result.view)]))
    for (const [sessionId, ids] of localTrees) {
      const completed = ids.map(id => ({ sessionId: id, view: views.get(id)! }))
      items.push({ sessionId, completion: { remote: [], completed } })
    }
    return { items }
  }

  private async sessionTrees(context: WorkspaceRequestContext, personKey: string, roots: string[]) {
    const visible = sql.join(this.visible(context), sql` AND `)
    const local = context.home.kind === 'organization' ? sql`1 = 1` : sql`(tree.runner_host_id IS NULL OR tree.runner_host_id = ${context.home.hostId})`
    const rows = await getDatabase().all<{
      root_id: string
      session_id: string
      organization_id: string
      publication: SessionRecord['publication']
      runner_host_id: string | null
      settled_at: number | null
    }>(sql`
      WITH RECURSIVE tree(root_id, session_id, runner_host_id) AS (
        SELECT session_id, session_id, runner_host_id FROM ${sessionTable}
        WHERE session_id IN (${sql.join(roots.map(id => sql`${id}`), sql`, `)}) AND started_at IS NOT NULL AND NOT ${isHostCopy()} AND ${visible}
        UNION
        SELECT tree.root_id, session_records.session_id, session_records.runner_host_id FROM ${sessionTable}
        JOIN tree ON session_records.parent_session_id = tree.session_id
        WHERE (${local} OR tree.session_id = tree.root_id) AND started_at IS NOT NULL AND ${visible}
      )
      SELECT tree.root_id, tree.session_id, tree.runner_host_id, session_records.organization_id, publication,
        COALESCE(reader_view.settled_at, session_records.settled_at) AS settled_at
      FROM tree JOIN ${sessionTable} ON session_records.session_id = tree.session_id
      LEFT JOIN ${personalResourceState} AS reader_view ON reader_view.resource_kind = 'session'
        AND reader_view.resource_id = tree.session_id AND reader_view.organization_id = session_records.organization_id
        AND reader_view.created_by = ${personKey}
      LIMIT ${SESSION_TREE_MAX + 1}
    `)
    if (rows.length > SESSION_TREE_MAX) throw new SolusApiError(413, 'payload_too_large', 'The session tree is too large to complete at once.')
    return rows
  }

  async update(context: WorkspaceRequestContext, sessionId: string, input: WorkspaceUpdateSession): Promise<WorkspaceSession> {
    input = workspaceUpdateSessionSchema.parse(input)
    requireScope(context, 'sessions:write')
    if (input.organizationId !== undefined) await this.moveToOrganization(context, sessionId, input.organizationId)
    const resource = { kind: 'session', id: sessionId } as const
    await this.requireHome(context, sessionId)
    await requireResource(this.shares, context, resource, 'read')
    if (input.autoSettle !== undefined) await requireResource(this.shares, context, resource, 'edit')
    const canReopen = input.settled === false && !await authorize(context.principal, 'edit', resource, { name: 'session.edit', resources: this.shares })
    return getDatabase().transaction(async () => {
      if (canReopen) await changeSessionStates([sessionId], { kind: 'reopen' })
      if (input.autoSettle !== undefined) await changeSessionStates([sessionId], { kind: 'auto-settle', isEnabled: input.autoSettle })
      if (input.pinOrderKey !== undefined || input.activeOrderKey !== undefined || input.settled !== undefined || input.archived !== undefined || input.snoozedUntil !== undefined) {
        const viewer = new SessionViewer(sessionId, this.personKey(context))
        if (input.pinOrderKey !== undefined) await viewer.reorder('pinned', input.pinOrderKey)
        if (input.activeOrderKey !== undefined) await viewer.reorder('active', input.activeOrderKey)
        if (input.settled === true) await viewer.settle()
        if (input.settled === false) await viewer.unsettle()
        if (input.archived === true) await viewer.archive()
        if (input.archived === false) await viewer.unarchive()
        if (input.snoozedUntil !== undefined) await viewer.snooze(input.snoozedUntil === null ? null : Date.parse(input.snoozedUntil), input.snoozeNote)
      }
      return this.readOne(context, sessionId)
    })
  }

  async links(context: WorkspaceRequestContext, sessionId: string, input: WorkspacePageQuery): Promise<WorkspaceSessionLinkPage> {
    const query = workspacePageQuerySchema.parse(input)
    requireScope(context, 'sessions:read')
    const items = await readOwnSessionArtifacts(apiScope(context), sessionId, actorFor(context.principal))
    if (!items.length) await requireResource(this.shares, context, { kind: 'session', id: sessionId }, 'read.transcript')
    const links = items.flatMap((item) => {
      const link = sessionLinkOf(sessionId, item)
      return link ? [link] : []
    })
    const offset = readOffset(query.cursor)
    return offsetPageOf(links.slice(offset, offset + query.limit), offset, query.limit, links.length > offset + query.limit)
  }

  private visible(context: WorkspaceRequestContext): SQL[] {
    return [scopeClause(apiScope(context), sql`session_records.organization_id`),
      workspaceResourceVisibility(context.principal, 'session', { id: sql`session_records.session_id`, organization: sql`session_records.organization_id`, owner: sql`session_records.created_by` })]
  }

  private personalScope(context: WorkspaceRequestContext): string {
    if (!isApiMode()) throw new SolusApiError(400, 'invalid_request', 'Only Solus Cloud keeps copies of personal sessions.')
    if (context.principal.kind !== 'org-member' || context.delegation || context.actingAgent) throw new SolusApiError(403, 'forbidden', 'A person is required.')
    return personMirrorScope(context.principal.userId)
  }

  private async moveToOrganization(context: WorkspaceRequestContext, sessionId: string, organizationId: string): Promise<void> {
    if (context.home.kind !== 'organization' || context.principal.kind !== 'org-member') throw new SolusApiError(400, 'invalid_request', 'Only the Solus API of an organization can take a personal session.')
    if (organizationId !== context.home.organizationId) throw new SolusApiError(400, 'invalid_request', 'The session can move only to the organization of the request.')
    this.personalScope(context)
    if (await getSessionRecord(organizationId, sessionId)) return
    const outcome = await movePersonalSession({ sessionId, accountId: context.principal.userId, organizationId })
    if (outcome === 'no-copy') throw new SolusApiError(409, 'conflict', 'Solus Cloud has no complete copy of this session yet.')
    if (outcome === 'running') throw new SolusApiError(409, 'conflict', 'This session is running on another machine. Stop it there, then move it.')
  }

  async admit(context: WorkspaceRequestContext, sessionId: string, input: WorkspaceAdmitSession): Promise<WorkspaceSessionAdmission> {
    input = workspaceAdmitSessionSchema.parse(input)
    requireScope(context, 'sessions:admit')
    const delegation = context.delegation
    if (!delegation || context.home.kind !== 'organization' || context.principal.kind !== 'org-member') {
      throw new SolusApiError(403, 'forbidden', 'Only a host acting for a person admits a session.')
    }
    try {
      await moveSessionToOrganization(sessionId, personMirrorScope(context.principal.userId), context.home.organizationId)
      const admission = await admitSession({ organizationId: context.home.organizationId, admissionId: sessionId, hostId: delegation.hostId, ownerKey: context.principal.userId })
      if (input.record) await this.writeAdmittedRecord(admission, input.record)
      return { sessionId: admission.admissionId, organizationId: admission.organizationId, ownerKey: admission.ownerKey, hostId: admission.hostId, admittedAt: apiTime(admission.createdAt) }
    } catch (error) {
      if (error instanceof SessionAdmissionConflict) throw new SolusApiError(409, 'conflict', error.message)
      throw error
    }
  }

  private async writeAdmittedRecord(admission: SessionAdmission, record: NonNullable<WorkspaceAdmitSession['record']>): Promise<void> {
    const { organizationId, admissionId: sessionId, hostId, ownerKey } = admission
    if (await getSessionRecord(organizationId, sessionId)) return
    await upsertSessionRecord(organizationId, {
      sessionId, provider: record.provider, projectPath: record.projectPath, cwd: record.cwd, projectRoot: record.cwd ? worktreeProjectRoot(record.cwd) : null, lastActivityAt: admission.createdAt, runnerHostId: hostId, status: 'running',
    })
    if (!record.privateToOwner) await this.shares.shareRunnerWrite({ kind: 'session', id: sessionId }, runnerPrincipalFor({ hostId, organizationId, ownerUserId: ownerKey, expiresAt: Date.now() }), ownerKey)
  }

  async get(context: WorkspaceRequestContext, sessionId: string, query: WorkspaceSessionGetQuery = {}): Promise<WorkspaceSession> {
    const { include } = workspaceSessionGetQuerySchema.parse(query)
    requireScope(context, 'sessions:read')
    return this.readOne(context, sessionId, include)
  }

  async list(context: WorkspaceRequestContext, input: WorkspaceSessionQuery): Promise<WorkspaceSessionPage> {
    const query = workspaceSessionQuerySchema.parse(input)
    requireScope(context, 'sessions:read')
    const byActivity = query.order === 'activity'
    const time = byActivity ? 'last_activity_at' : 'created_at'
    const scope = query.home === 'person' ? this.personalScope(context) : apiScope(context)
    const filters = [...(query.home === 'person' ? [scopeClause(scope, sql`session_records.organization_id`)] : this.visible(context)),
      seekClause(sql`session_records.${sql.identifier(time)}`, sql`session_records.session_id`, readCursor(query.cursor))]
    if (query.repositoryKey) filters.push(sql`project_remote = ${query.repositoryKey}`)
    if (query.cwd !== undefined) {
      const normalized = trimTrailingSeparators(query.cwd)
      const encoded = encodePathAsFolder(normalized)
      filters.push(query.includeWorktrees && !isSolusWorktreePath(normalized)
        ? sql`(project_path = ${encoded} OR project_path LIKE ${encoded + SOLUS_WORKTREE_ENCODED_MARKER + '%'} OR (is_worktree = 1 AND project_root = ${normalized}))`
        : sql`project_path = ${encoded}`)
    }
    if (query.place) filters.push(sql`session_records.place = ${query.place}`)
    if (query.provider) filters.push(sql`provider = ${query.provider}`)
    if (query.sessionIds) filters.push(sql`session_records.session_id IN (${sql.join(query.sessionIds.map(id => sql`${id}`), sql`, `)})`)
    const reader = this.reader(context)
    if (query.parentSessionId) filters.push(sql`session_records.parent_session_id = ${query.parentSessionId}`)
    else if (!query.includeChildren && (query.home !== 'person' || !query.sessionIds)) filters.push(sql`session_records.parent_session_id IS NULL`)
    if (query.scope === 'pinned') filters.push(sql`reader_view.pinned_at IS NOT NULL AND reader_view.archived_at IS NULL`)
    if (query.scope === 'archived') filters.push(sql`reader_view.archived_at IS NOT NULL`)
    const where = sql.join(filters, sql` AND `)
    const records = query.scope === 'list' && !query.parentSessionId
      ? await readSessionListPage(where, query.limit + 1, time, reader, query.settledAfter === undefined ? undefined : Date.parse(query.settledAfter))
      : await readSessionMetadataPage(where, query.limit + 1, time, reader)
    const page = pageOf(await this.records(context, records, query.include, scope), query.limit,
      item => ({ time: Date.parse(byActivity ? item.updatedAt : item.createdAt), id: item.id }))
    return { ...page, indexing: sessionRecordsIndexing() }
  }

  async search(context: WorkspaceRequestContext, input: WorkspaceSessionSearchQuery): Promise<WorkspaceSessionSearchPage> {
    const parsed = workspaceSessionSearchQuerySchema.parse(input)
    const query = { ...parsed, limit: Math.min(parsed.limit, SESSION_SEARCH_PAGE_MAX), offset: readOffset(parsed.cursor) }
    requireScope(context, 'sessions:read')
    const workspace = isApiMode()
    const { hits, total } = workspace ? await this.mirroredHits(context, query) : await this.indexedHits(context, query)
    const indexing = sessionRecordsIndexing()
    if (hits.length === 0) return { items: [], nextCursor: null, total, indexing }
    const ids = [...new Set(hits.map(hit => hit.sessionId))]
    const records = await readSessionMetadataPage(sql.join([...this.visible(context),
      sql`session_records.session_id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})`], sql` AND `), ids.length, 'created_at', this.reader(context))
    const sessions = new Map((await this.records(context, records, query.include)).map(session => [session.id, session]))
    const items: WorkspaceSessionSearchHit[] = []
    for (const hit of hits) {
      const session = sessions.get(hit.sessionId)
      if (!session) continue
      const { matches, rank, reason } = hit
      items.push({ session, rank: matches[0]?.rank ?? rank, timestamp: matches[0]?.timestamp ?? session.updatedAt, reason, matches })
    }
    return { ...offsetPageOf(items, query.offset, query.limit, total > query.offset + query.limit), total, indexing }
  }

  private async readableViews(context: WorkspaceRequestContext, sessionIds: readonly string[]): Promise<Map<string, number | null>> {
    const { personKey } = this.reader(context)
    const views = new Map<string, number | null>()
    for (let start = 0; start < sessionIds.length; start += READABLE_CHUNK) {
      const chunk = sessionIds.slice(start, start + READABLE_CHUNK)
      const rows = await getDatabase().all<{ session_id: string; viewed_at: number | null }>(sql`
        SELECT session_records.session_id, reader_view.viewed_at FROM ${sessionTable}
        LEFT JOIN ${personalResourceState} AS reader_view
          ON reader_view.resource_kind = 'session' AND reader_view.resource_id = session_records.session_id
          AND reader_view.organization_id = session_records.organization_id AND reader_view.created_by = ${personKey ?? ''}
        WHERE ${sql.join(this.visible(context), sql` AND `)} AND session_records.started_at IS NOT NULL AND ${SEARCHABLE_SESSION}
          AND session_records.session_id IN (${sql.join(chunk.map(id => sql`${id}`), sql`, `)})`)
      for (const row of rows) views.set(row.session_id, row.viewed_at)
    }
    return views
  }

  private async indexedHits(context: WorkspaceRequestContext, query: SearchRequest): Promise<HitsPage> {
    if (query.repositoryKey) throw new SolusApiError(400, 'invalid_request', 'A host finds the sessions of one project by projectRoot. Only the Solus API of an organization accepts repositoryKey.')
    const match = matchSessionIndex(query.q, {
      projectRoot: query.projectRoot,
      chats: query.place === 'chat',
      providers: query.provider ? [query.provider] : undefined,
      namesOnly: query.namesOnly,
      activeSince: query.activeSince === undefined ? undefined : Date.parse(query.activeSince),
      exactLinks: await exactSessionLinks(query.q, apiScope(context)),
      metadata: await pullRequestNames(apiScope(context)),
    })
    const views = await this.readableViews(context, match.matched.map(({ candidate }) => candidate.sessionId))
    const viewedAt = new Map<string, number>()
    for (const [sessionId, at] of views) if (at !== null) viewedAt.set(sessionId, at)
    const page = pageSessionMatches(match, { sessionIds: new Set(views.keys()), viewedAt, limit: query.limit, offset: query.offset })
    return {
      total: page.total,
      hits: page.results.map(result => ({
        sessionId: result.session.sessionId,
        rank: result.rank,
        reason: result.reason,
        matches: [...(result.messageId >= 0 ? [result] : []), ...result.additionalMatches ?? []]
          .map(hit => ({ snippet: hit.snippet, timestamp: apiTime(hit.ts), messagePosition: hit.messageId, rank: hit.rank, target: searchTarget(hit.target) })),
      })),
    }
  }

  private async mirroredHits(context: WorkspaceRequestContext, query: SearchRequest): Promise<HitsPage> {
    const records = [...this.visible(context)]
    if (query.projectRoot) records.push(sql`session_records.project_root = ${query.projectRoot}`)
    if (query.repositoryKey) records.push(sql`session_records.project_remote = ${query.repositoryKey}`)
    if (query.place) records.push(sql`session_records.place = ${query.place}`)
    if (query.provider) records.push(sql`session_records.provider = ${query.provider}`)
    if (query.activeSince !== undefined) records.push(sql`session_records.last_activity_at >= ${Date.parse(query.activeSince)}`)
    records.push(sql`session_records.started_at IS NOT NULL`, SEARCHABLE_SESSION)
    const db = getDatabase()
    const search = new SearchQuery(query.q)
    const page = await searchIndexFor(db.engine).searchSessions(db, {
      query: search, namesOnly: query.namesOnly, records: sql.join(records, sql` AND `), limit: query.limit, offset: query.offset,
      exactLinks: await exactSessionLinks(query.q, apiScope(context)),
      metadata: await pullRequestNames(apiScope(context)),
    })
    return {
      total: page.total,
      hits: page.sessions.map((session) => {
        const rank = session.rank
        return {
          sessionId: session.sessionId,
          rank,
          reason: session.reason,
          matches: session.passages.map(passage => ({
            snippet: search.passage(passage.content, SNIPPET_HIT_OPEN, SNIPPET_HIT_CLOSE),
            timestamp: apiTime(Math.max(0, Math.trunc(passage.timestamp ?? 0))),
            messagePosition: passage.position,
            rank,
            target: searchTarget(passage.target),
          })),
        }
      }),
    }
  }

  async turnDiff(context: WorkspaceRequestContext, sessionId: string, turnIndex: number): Promise<SessionTurnDiff> {
    requireScope(context, 'sessions:read')
    if (context.principal.kind !== 'org-member') return { status: 'not-available' }
    const scope = await readerMirrorScope(actorFor(context.principal), sessionId, 'read.diffs')
    return scope === null ? { status: 'not-available' } : readTurnDiff(scope, sessionId, turnIndex)
  }

  async messages(context: WorkspaceRequestContext, sessionId: string, query: WorkspacePageQuery): Promise<WorkspaceTranscriptPage> {
    requireScope(context, 'sessions:read')
    const page = await readApiTranscript(context, sessionId, workspacePageQuerySchema.parse(query))
    if (!page.items.length) await this.readOne(context, sessionId)
    return page
  }
}
