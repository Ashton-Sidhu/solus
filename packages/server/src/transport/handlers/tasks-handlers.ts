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
import { permissionsFor } from '../../admission/access-policy'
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
import { linkTask, linkTaskSession, taskAttachments, unlinkTask, unlinkTaskSession } from '../../data/tasks/task-attachments'
import { readTasksLinkingTargets } from '../../data/tasks/task-links'
import { attachLinkedContent } from '../../data/tasks/linked-content'
import { attachArtifactToTask } from '../../data/tasks/task-artifacts'
import { prepareSessionTask } from '../../data/tasks/session-task'
import { taskIdsForSessions, issuesOfSession } from '../../data/tasks/task-sessions'
import { stopPullRequestWatch } from '../../data/sessions/pull-request-watches'
import { readSessionArtifacts } from '../../data/sessions/session-artifacts'
import { organizationOfSession } from '../../data/sessions/session-records'
import { startSessionPullRequestWatch } from '../../prs/start-pull-request-watch'
import { getDatabase } from '../../db/database'
import { readTaskSidebarSnapshot } from '../../data/tasks/task-sidebar'
import { taskListChangesSince, taskListRevision } from '../../data/tasks/task-revisions'
import { searchTaskComments } from '../../data/tasks/comment-search'
import { defaultTaskSourceOptionsDeps, taskSourceOptions } from '../../data/tasks/source-options'
import { listProjects } from '../../project-config/projects-manifest'
import { isForkCheckout, resolveRepositoryKey } from '../../git/git-helpers'
import { projectsVisibleTo } from './setup-handlers'
import { loadMoreTaskSource, startTaskSourcePolling, issuesSources } from '../../data/tasks/task-sources'
import type { TaskReader } from '../../data/tasks/task-store'
import type { HandlerCtx, SolusServer } from '../server'
import { organizationForNew, recordScopeOf, type Principal } from '../../admission/principal'
import { attributionOf, ownerKeyOf } from '../../admission/actor'
import { hostUserKey } from '../../host/host-user'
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


function readerOf(ctx: HandlerCtx): TaskReader {
  return { personKey: ownerKeyOf(ctx.actor) ?? hostUserKey(), scope: recordScopeOf(ctx.principal) }
}

function taskListReaderKey(principal: Principal, personKey: string): string {
  const identity = 'expiresAt' in principal ? { ...principal, expiresAt: 0 } : principal
  return createHash('sha256')
    .update(JSON.stringify([identity, recordScopeOf(principal), personKey]))
    .digest('hex')
    .slice(0, 16)
}

export function registerTasksHandlers(server: SolusServer, deps: { attachmentsOnly?: boolean } = {}): void {
  registerAttachmentHandlers(server, deps.attachmentsOnly === true)
  if (deps.attachmentsOnly) return
  startTaskSourcePolling()

  server.register('issuesSourceOptions', (_args, ctx) => taskSourceOptions({
    ...defaultTaskSourceOptionsDeps,
    projectRepositories: async () => {
      const recent = projectsVisibleTo(ctx.principal, await listProjects())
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
    resolveTaskUrl(recordScopeOf(ctx.principal), url, readerOf(ctx).personKey, options?.detailsOnly === true))

  server.register('issuesSearch', (args) => {
    const [sources, query, involvement] = args
    return searchTasks(taskSourcesSchema.parse(sources), query, z.enum(['all', 'authored', 'assigned', 'mentioned']).default('all').parse(involvement))
  })

  server.register('issuesGet', (args, ctx) => {
    const [id, options] = args
    const read = taskReadOptionsSchema.parse(options ?? { section: 'details' })
    const taskId = z.string().min(1).max(512).parse(id)
    if (read.section === 'provider') return inspectTask(taskId, read.cursor, read.timelineOnly)
    if (read.cached) return taskDetails(recordScopeOf(ctx.principal), taskId, readerOf(ctx).personKey)
    return getTask(recordScopeOf(ctx.principal), taskId, readerOf(ctx).personKey, { providerMetadata: true })
  })

  server.register('issuesCreate', (args, ctx) => {
    const [input] = args
    return createTask({ ...input, source: issueSourceSchema.parse(input.source) }, readerOf(ctx).personKey)
  })

  server.register('issuesUpdate', (args) => {
    const [id, patch] = args
    return updateTask(id, patch)
  })

  server.register('issuesMove', (args) => {
    const [id, target] = args
    return moveTask(id, taskMoveTargetSchema.parse(target))
  })

  server.register('issuesDelete', (args) => {
    const [id] = args
    return deleteTask(id)
  })

  server.register('issuesMarkRead', (args, ctx) => {
    const [id, read] = args
    return markTaskRead(id, readerOf(ctx).personKey, read)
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
    const scope = recordScopeOf(ctx.principal)
    const keepDraftOnFailure = 'draft' in input
    const comment = keepDraftOnFailure ? input.draft : input
    return commentOnTask(scope, id, { ...comment, by }, { keepDraftOnFailure })
  })

  server.register('issuesRetryComment', (args, ctx) => {
    const [id, commentId] = args
    return retryTaskComment(recordScopeOf(ctx.principal), id, commentId)
  })

  server.register('issuesDeleteComment', (args, ctx) => {
    const [id, commentId] = args
    return deleteTaskComment(recordScopeOf(ctx.principal), id, commentId)
  })

  server.register('issuesListAssigneeCandidates', (args) => {
    const [target] = args
    return listTaskAssignees('issueId' in target ? target : {
      source: issueSourceSchema.parse(target.source),
      query: z.string().trim().max(MAX_ASSIGNEE_QUERY_LENGTH).optional().parse(target.query),
    })
  })

  server.register('issuesAttachArtifact', (args, ctx) => {
    const [taskId, workId] = args
    return attachArtifactToTask(recordScopeOf(ctx.principal), taskId, workId, attributionOf(ctx.actor))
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

function registerAttachmentHandlers(server: SolusServer, attachmentsOnly: boolean): void {
  const changedTasksSince = async (ctx: HandlerCtx, revision: string, readerKey: string): Promise<string[] | null> => {
    const changes = taskListChangesSince(revision, readerKey)
    if (!changes || changes.sessionIds.length > MAX_RESUMED_SESSION_IDS) return null
    const linked = await taskIdsForSessions(recordScopeOf(ctx.principal), changes.sessionIds)
    return [...new Set([...changes.taskIds, ...linked])]
  }

  server.register('issuesList', async (args, ctx) => {
    const parsed = issueListRequestSchema.safeParse(args[0])
    if (!parsed.success) throw new Error(`An issue list read names at most ${MAX_ISSUE_SOURCES} sources, ${MAX_SIDEBAR_ISSUE_IDS} issue ids and one revision.`)
    const filter = parsed.data
    const reader = readerOf(ctx)
    let sources: IssueSourceState[] | undefined
    if (filter?.sources) {
      if (attachmentsOnly) throw new Error('This host reads no issue sources.')
      if (!permissionsAllow(permissionsFor(ctx.principal), 'host.use')) throw new Error('Reading issue sources needs a person who may use this host.')
      if (filter.loadMore) {
        const source = filter.sources.find((candidate) => issueSourceKey(candidate) === filter.loadMore)
        if (!source) throw new Error('loadMore names a source that the request does not list.')
        await loadMoreTaskSource(source, reader.personKey)
      }
      sources = await issuesSources(filter.sources, reader.personKey, { refresh: filter.refresh })
    }
    if (filter?.issueIds?.length === 0) return { tasks: [], sessionsByTask: {}, ...(sources && { sources }) }
    const readerKey = taskListReaderKey(ctx.principal, reader.personKey)
    const revision = filter?.issueIds ? undefined : taskListRevision(readerKey)
    const changed = !filter?.issueIds && filter?.since ? await changedTasksSince(ctx, filter.since, readerKey) : null
    const changedTaskIds = changed && changed.length <= MAX_SIDEBAR_ISSUE_IDS ? changed : undefined
    if (changedTaskIds?.length === 0) return { tasks: [], sessionsByTask: {}, revision, changedTaskIds, ...(sources && { sources }) }
    const taskIds = filter?.issueIds ?? changedTaskIds
    const startedAt = performance.now()
    const snapshot = await readTaskSidebarSnapshot(reader, taskIds)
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
    return searchTaskComments(readerOf(ctx), query)
  })

  server.register('issuesAttachments', (args, ctx) => {
    const [id] = args
    return taskAttachments(recordScopeOf(ctx.principal), id)
  })

  server.register('issuesLinkSession', (args, ctx) => {
    const [taskId, sessionId, role, execution] = args
    return linkTaskSession(organizationForNew(ctx.principal), taskId, sessionId, role ?? 'working', { execution, startedBy: attributionOf(ctx.actor) })
  })

  server.register('issuesUnlinkSession', (args, ctx) => {
    const [taskId, sessionId] = args
    return unlinkTaskSession(recordScopeOf(ctx.principal), taskId, sessionId, attributionOf(ctx.actor))
  })

  server.register('sessionArtifactsList', async (args) => {
    const [sessionId] = args
    return readSessionArtifacts(await organizationOfSession(sessionId), sessionId)
  })

  server.register('issuesLink', async (args, ctx) => {
    const [taskId, input] = args
    await linkTask(organizationForNew(ctx.principal), taskId, input, attributionOf(ctx.actor))
    return taskAttachments(recordScopeOf(ctx.principal), taskId)
  })

  server.register('issuesUnlink', async (args, ctx) => {
    const [taskId, kind, targetKey, targetScope] = args
    const scope = recordScopeOf(ctx.principal)
    await unlinkTask(scope, taskId, kind, targetKey, targetScope ?? '', attributionOf(ctx.actor))
    return taskAttachments(scope, taskId)
  })

  server.register('linkedSessions', ([input], { actor }) =>
    readLinkedSessions(actor, linkedSessionTargetSchema.parse(input)))

  server.register('issuesLinkedTo', (args, ctx) => {
    const [targets] = args
    return readTasksLinkingTargets(getDatabase(), recordScopeOf(ctx.principal), targets)
  })

  server.register('issuesOfSession', (args, ctx) => {
    const [sessionId] = args
    return issuesOfSession(recordScopeOf(ctx.principal), sessionId)
  })

  server.register('issuesPrepareForSession', async (args, ctx) => {
    const [input] = args
    const scope = recordScopeOf(ctx.principal)
    if (attachmentsOnly) return { task: null, snapshot: null } satisfies PrepareSessionIssueResult
    const task = await prepareSessionTask(organizationForNew(ctx.principal), input)
    const snapshot = task && input.includeSnapshot
      ? await attachLinkedContent(scope, await taskSnapshot(scope, task.id))
      : null
    return { task, snapshot } satisfies PrepareSessionIssueResult
  })

  server.register('issuesSnapshot', async (args, ctx) => {
    const [taskId] = args
    if (attachmentsOnly) throw new Error('This host holds the links of the task, not the task. Read it from the host that has its project.')
    const scope = recordScopeOf(ctx.principal)
    return attachLinkedContent(scope, await taskSnapshot(scope, taskId))
  })
}
