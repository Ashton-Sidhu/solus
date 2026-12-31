import { linkedSessionTargetSchema } from '@solus/contracts/linked-sessions'
import { readLinkedSessions } from '../../data/sessions/linked-sessions'
import { taskReadOptionsSchema } from '@solus/contracts/task-read'
import { inspectTask, reactToTask, taskTemplates, resolveTaskUrl } from '../../data/tasks/task-inspection'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import type { IssueSourceState, PrepareSessionIssueResult } from '@solus/contracts/task-types'
import { ISSUE_COMMENT_AUDIENCES, MAX_SIDEBAR_ISSUE_IDS } from '@solus/contracts/task-types'
import { MAX_ASSIGNEE_QUERY_LENGTH, MAX_ISSUE_SOURCES, issueSourceKey, issueSourceSchema } from '@solus/contracts/task-sources'
import { permissionsAllow } from '@solus/contracts/permissions'
import { assertRpcAccess, permissionsFor, type ResourceAccess } from '../../admission/access-policy'
import {
  commentOnTask,
  createTask,
  deleteTask,
  deleteTaskComment,
  getTask,
  listTaskAssignees,
  markTaskRead,
  moveTask,
  retryTaskComment,
  searchTasks,
  taskDetails,
  taskSnapshot,
  updateTask,
} from '../../data/tasks/task'
import { readableIssueIds } from '../../data/links/readable-targets'
import { linkTask, linkTaskSession, taskAttachments, unlinkTask, unlinkTaskSession } from '../../data/tasks/task-attachments'
import { readTasksLinkingTargets } from '../../data/tasks/task-links'
import { attachLinkedContent } from '../../data/tasks/linked-content'
import { attachArtifactToTask } from '../../data/tasks/task-artifacts'
import { prepareSessionTask } from '../../data/tasks/session-task'
import { taskIdsForSessions, issuesOfSession } from '../../data/tasks/task-sessions'
import { stopPullRequestWatch } from '../../data/sessions/pull-request-watches'
import { readSessionArtifacts } from '../../data/sessions/session-artifacts'
import { startSessionPullRequestWatch } from '../../prs/start-pull-request-watch'
import { getDatabase } from '../../db/database'
import { readTaskSidebarSnapshot } from '../../data/tasks/task-sidebar'
import { taskListChangesSince, taskListRevision } from '../../data/tasks/task-revisions'
import { searchTaskComments } from '../../data/tasks/comment-search'
import { defaultTaskSourceOptionsDeps, taskSourceOptions } from '../../data/tasks/source-options'
import { listFolders } from '../../project-config/projects-manifest'
import { isForkCheckout, resolveRepositoryKey } from '../../git/git-helpers'
import { projectsVisibleTo } from './setup-handlers'
import { loadMoreTaskSource, startTaskSourcePolling, issuesSources } from '../../data/tasks/task-sources'
import { issueReaderKey } from '../../data/tasks/task-store'
import type { HandlerCtx, SolusServer } from '../server'
import { organizationForNew, recordScopeOf, type Principal } from '../../admission/principal'
import { attributionOf } from '../../admission/actor'
import { createLogger, isDebugEnabled } from '../../logger'

const log = createLogger('main', 'tasks-handlers')

const RECENT_PROJECTS_FOR_SOURCES = 8
const MAX_RESUMED_SESSION_IDS = 1000
const taskSourcesSchema = z.array(issueSourceSchema).max(MAX_ISSUE_SOURCES)
const issueListRequestSchema = z.object({
  sources: taskSourcesSchema.optional(),
  refresh: z.enum(['stale', 'force']).optional(),
  loadMore: z.string().max(1024).optional(),
  issueIds: z.array(z.string()).max(MAX_SIDEBAR_ISSUE_IDS).optional(),
  since: z.string().max(200).optional(),
}).nullish()
const taskMoveTargetSchema = z.union([
  z.strictObject({ sourceKey: z.string().min(1), columnId: z.string().min(1) }),
  z.strictObject({ category: z.enum(['open', 'active', 'done']) }),
  z.strictObject({ statusId: z.string().min(1).max(512) }),
])


function taskListReaderKey(principal: Principal, personKey: string): string {
  const identity = 'expiresAt' in principal ? { ...principal, expiresAt: 0 } : principal
  return createHash('sha256')
    .update(JSON.stringify([identity, recordScopeOf(principal), personKey]))
    .digest('hex')
    .slice(0, 16)
}

export function registerTasksHandlers(server: SolusServer, deps: { attachmentsOnly?: boolean; resources: ResourceAccess }): void {
  registerAttachmentHandlers(server, deps.attachmentsOnly === true, deps.resources)
  if (deps.attachmentsOnly) return
  startTaskSourcePolling()

  server.register('issuesSourceOptions', (_args, ctx) => taskSourceOptions({
    ...defaultTaskSourceOptionsDeps,
    projectRepositories: async () => {
      const recent = projectsVisibleTo(ctx.principal, await listFolders())
        .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
        .slice(0, RECENT_PROJECTS_FOR_SOURCES)
      const read = await Promise.all(recent.map(async (project) => {
        const repositoryKey = await resolveRepositoryKey(project.path)
        return repositoryKey ? [{ repositoryKey, isFork: await isForkCheckout(project.path) }] : []
      }))
      return read.flat()
    },
  }))
  server.register('issuesReact', ([id, targetId, content, add]) => reactToTask(id, targetId, content, add))
  server.register('issuesTemplates', ([source]) => taskTemplates(issueSourceSchema.parse(source)))
  server.register('issuesResolve', ([url, options], ctx) =>
    resolveTaskUrl(ctx.actor, url))

  server.register('issuesSearch', (args) => {
    const [sources, query, involvement] = args
    return searchTasks(taskSourcesSchema.parse(sources), query, z.enum(['all', 'authored', 'assigned', 'mentioned']).default('all').parse(involvement))
  })

  server.register('issuesGet', (args, ctx) => {
    const [id, options] = args
    const read = taskReadOptionsSchema.parse(options ?? { section: 'details' })
    const taskId = z.string().min(1).max(512).parse(id)
    if (read.section === 'provider') return inspectTask(taskId, read.cursor, read.timelineOnly)
    if (read.cached) return taskDetails(ctx.actor, taskId)
    return getTask(ctx.actor, taskId, { providerMetadata: true })
  })

  server.register('issuesCreate', (args, ctx) => {
    const [input] = args
    return createTask({ ...input, source: issueSourceSchema.parse(input.source) }, issueReaderKey(ctx.actor))
  })

  server.register('issuesUpdate', (args, ctx) => {
    const [id, patch] = args
    return updateTask(ctx.actor, id, patch)
  })

  server.register('issuesMove', (args, ctx) => {
    const [id, target] = args
    return moveTask(ctx.actor, id, taskMoveTargetSchema.parse(target))
  })

  server.register('issuesDelete', (args, ctx) => {
    const [id] = args
    return deleteTask(ctx.actor, id)
  })

  server.register('issuesMarkRead', (args, ctx) => {
    const [id, read] = args
    return markTaskRead(ctx.actor, id, read)
  })

  server.register('issuesComment', (args, ctx) => {
    const [id, raw] = args
    const audience = z.enum(ISSUE_COMMENT_AUDIENCES)
    const input = z.union([
      z.string().transform((body) => ({ body })),
      z.object({ body: z.string(), audience }),
      z.object({ draft: z.object({ body: z.string(), audience: audience.optional() }) }),
    ]).parse(raw)
    const by = attributionOf(ctx.actor)
    const keepDraftOnFailure = 'draft' in input
    const comment = keepDraftOnFailure ? input.draft : input
    return commentOnTask(ctx.actor, id, { ...comment, by }, { keepDraftOnFailure })
  })

  server.register('issuesRetryComment', (args, ctx) => {
    const [id, commentId] = args
    return retryTaskComment(ctx.actor, id, commentId)
  })

  server.register('issuesDeleteComment', (args, ctx) => {
    const [id, commentId] = args
    return deleteTaskComment(ctx.actor, id, commentId)
  })

  server.register('issuesListAssigneeCandidates', (args, ctx) => {
    const [target] = args
    const query = z.string().trim().max(MAX_ASSIGNEE_QUERY_LENGTH).optional().parse(target.query)
    return listTaskAssignees(ctx.actor, 'issueId' in target
      ? { issueId: target.issueId, query }
      : { source: issueSourceSchema.parse(target.source), query })
  })

  server.register('issuesAttachArtifact', (args, ctx) => {
    const [taskId, workId] = args
    return attachArtifactToTask(ctx.actor, taskId, workId, attributionOf(ctx.actor))
  })

  server.register('sessionPullRequestWatch', async (args) => {
    const [sessionId, repository, number, watching] = args
    if (!watching) {
      await stopPullRequestWatch(sessionId, repository, number)
      return 'stopped'
    }
    return startSessionPullRequestWatch(sessionId, repository, number)
  })
}

function registerAttachmentHandlers(server: SolusServer, attachmentsOnly: boolean, resources: ResourceAccess): void {
  const changedTasksSince = async (ctx: HandlerCtx, revision: string, readerKey: string): Promise<string[] | null> => {
    const changes = taskListChangesSince(revision, readerKey)
    if (!changes || changes.sessionIds.length > MAX_RESUMED_SESSION_IDS) return null
    const linked = await taskIdsForSessions(recordScopeOf(ctx.principal), changes.sessionIds)
    const taskIds = [...new Set([...changes.taskIds, ...linked])]
    return attachmentsOnly ? [...await readableIssueIds(ctx.actor, taskIds)] : taskIds
  }

  server.register('issuesList', async (args, ctx) => {
    const parsed = issueListRequestSchema.safeParse(args[0])
    if (!parsed.success) throw new Error(`An issue list read names at most ${MAX_ISSUE_SOURCES} sources, ${MAX_SIDEBAR_ISSUE_IDS} issue ids and one revision.`)
    const filter = parsed.data
    const personKey = issueReaderKey(ctx.actor)
    let sources: IssueSourceState[] | undefined
    if (filter?.sources) {
      if (attachmentsOnly) throw new Error('This host reads no issue sources.')
      if (!permissionsAllow(permissionsFor(ctx.principal), 'host.use')) throw new Error('Reading issue sources needs a person who may use this host.')
      if (filter.loadMore) {
        const source = filter.sources.find((candidate) => issueSourceKey(candidate) === filter.loadMore)
        if (!source) throw new Error('loadMore names a source that the request does not list.')
        await loadMoreTaskSource(source, personKey)
      }
      sources = await issuesSources(filter.sources, personKey, { refresh: filter.refresh })
    }
    if (filter?.issueIds?.length === 0) return { tasks: [], sessionsByTask: {}, ...(sources && { sources }) }
    const readerKey = taskListReaderKey(ctx.principal, personKey)
    const revision = filter?.issueIds ? undefined : taskListRevision(readerKey)
    const changed = !filter?.issueIds && filter?.since ? await changedTasksSince(ctx, filter.since, readerKey) : null
    const changedTaskIds = changed && changed.length <= MAX_SIDEBAR_ISSUE_IDS ? changed : undefined
    if (changedTaskIds?.length === 0) return { tasks: [], sessionsByTask: {}, revision, changedTaskIds, ...(sources && { sources }) }
    const taskIds = filter?.issueIds ?? changedTaskIds
    const startedAt = performance.now()
    const snapshot = await readTaskSidebarSnapshot(ctx.actor, taskIds)
    if (isDebugEnabled()) {
      log.debug('tasks_sidebar_snapshot_read', {
        clientId: ctx.clientId,
        requestedTaskCount: taskIds?.length ?? null,
        resumed: changedTaskIds !== undefined,
        readMs: Math.round(performance.now() - startedAt),
        taskCount: snapshot.tasks.length,
        bytes: Buffer.byteLength(JSON.stringify(snapshot)),
      })
    }
    if (revision) snapshot.revision = revision
    if (changedTaskIds) snapshot.changedTaskIds = changedTaskIds
    if (sources) snapshot.sources = sources
    return snapshot
  })

  server.register('issuesSearchComments', (args, ctx) => {
    const [query] = args
    return searchTaskComments(ctx.actor, query)
  })

  server.register('issuesAttachments', (args, ctx) => {
    const [id] = args
    return taskAttachments(ctx.actor, id)
  })

  server.register('issuesLinkSession', (args, ctx) => {
    const [taskId, sessionId, role, execution] = args
    return linkTaskSession(organizationForNew(ctx.principal), taskId, sessionId, role ?? 'working', { execution, startedBy: attributionOf(ctx.actor) })
  })

  server.register('issuesUnlinkSession', (args, ctx) => {
    const [taskId, sessionId] = args
    return unlinkTaskSession(recordScopeOf(ctx.principal), taskId, sessionId, attributionOf(ctx.actor))
  })

  server.register('sessionArtifactsList', ([sessionId], ctx) =>
    readSessionArtifacts(ctx.actor, sessionId, () => assertRpcAccess('sessionArtifactsList', ctx.principal, [sessionId], resources)))

  server.register('issuesLink', async (args, ctx) => {
    const [taskId, input] = args
    await linkTask(organizationForNew(ctx.principal), taskId, input, attributionOf(ctx.actor))
    return taskAttachments(ctx.actor, taskId)
  })

  server.register('issuesUnlink', async (args, ctx) => {
    const [taskId, kind, targetKey, targetScope] = args
    await unlinkTask(ctx.actor, taskId, kind, targetKey, targetScope ?? '', attributionOf(ctx.actor))
    return taskAttachments(ctx.actor, taskId)
  })

  server.register('linkedSessions', ([input], { actor }) =>
    readLinkedSessions(actor, linkedSessionTargetSchema.parse(input)))

  server.register('issuesLinkedTo', (args, ctx) => {
    const [targets] = args
    return readTasksLinkingTargets(getDatabase(), ctx.actor, targets)
  })

  server.register('issuesOfSession', (args, ctx) => {
    const [sessionId] = args
    return issuesOfSession(ctx.actor, sessionId)
  })

  server.register('issuesPrepareForSession', async (args, ctx) => {
    const [input] = args
    if (attachmentsOnly) return { task: null, snapshot: null } satisfies PrepareSessionIssueResult
    const task = await prepareSessionTask(ctx.actor, organizationForNew(ctx.principal), input)
    const snapshot = task && input.includeSnapshot
      ? await attachLinkedContent(ctx.actor, await taskSnapshot(ctx.actor, task.id))
      : null
    return { task, snapshot } satisfies PrepareSessionIssueResult
  })

  server.register('issuesSnapshot', async (args, ctx) => {
    const [taskId] = args
    if (attachmentsOnly) throw new Error('This host holds the links of the task, not the task. Read it from the host that has its project.')
    return attachLinkedContent(ctx.actor, await taskSnapshot(ctx.actor, taskId))
  })
}
