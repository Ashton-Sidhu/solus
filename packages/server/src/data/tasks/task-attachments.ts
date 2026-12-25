import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import type {
  IssueAttachments,
  IssueLinkInput,
  IssueLinkKind,
  IssueSessionRole,
} from '@solus/contracts/task-types'
import type { Attribution } from '@solus/contracts/user'
import type { Actor } from '../../admission/actor'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import { createLogger } from '../../logger'
import { resolvePullRequestUrl } from '../../providers/pull-request-url'
import { activityFor } from '../activity/activity'
import { resourceLinks } from '../links/schema'
import { organizationsIn, scopeClause } from '../scope'
import { sessionIdentityOf } from '../sessions/session-identity'
import { linkSessionPullRequest, unlinkSessionPullRequest } from '../sessions/session-pull-requests'
import { agentAttribution } from '../stored-attribution'
import { readSessionOutputs } from './session-outputs'
import { TASK_ACTIVITY_LIMIT, visibleTaskActivity } from './task-activity'
import { claimSessionOutputLink, deleteTaskLink, readTaskLinks, setTaskLinkPin, writeTaskLink, type TaskLinkWrite } from './task-links'
import { deleteSessionLink, emitSessionIssuesChanged, taskSessions, writeSessionLink, type SessionLinkDetails } from './task-sessions'
import { assertTaskKey, database, emitChanged, normalizedOptional } from './task-store'


const log = createLogger('main', 'task-attachments')

const existingPrLinkRowSchema = z.object({
  target_scope: z.string(),
  url: z.string().nullable(),
  title: z.string(),
  origin_session_id: z.string().nullable(),
})
const workingOwnerRowSchema = z.object({ issue_id: z.string(), session_id: z.string(), organization_id: z.string() })

interface PrLinkIdentity {
  title: string
  originSessionId: string | null
}

function nextPrLinkIdentity(
  existing: z.infer<typeof existingPrLinkRowSchema>,
  input: { title?: string; originSessionId: string | null; claimsRow: boolean },
): PrLinkIdentity {
  const suppliedTitle = input.title?.trim()
  if (input.claimsRow) {
    return {
      title: suppliedTitle || existing.title,
      originSessionId: input.originSessionId ?? existing.origin_session_id,
    }
  }
  return {
    title: existing.title || suppliedTitle || '',
    originSessionId: existing.origin_session_id ?? input.originSessionId,
  }
}

export interface TaskPullRequestInput {
  number: number
  title?: string
  url?: string | null
  targetScope: string
  originSessionId?: string | null
  automatic?: boolean
}

export async function taskAttachments(actor: Actor, taskId: string): Promise<IssueAttachments> {
  assertTaskKey(taskId)
  const db = database()
  return {
    links: await readTaskLinks(db, actor, taskId),
    activity: await activityFor(recordScopeOf(actor.principal), { kind: 'issue', id: taskId }, { limit: TASK_ACTIVITY_LIMIT, visible: visibleTaskActivity(actor, db), db }),
  }
}

export async function linkTask(organizationId: string, taskId: string, input: IssueLinkInput, by: Attribution): Promise<void> {
  if (input.kind === 'pr') {
    await linkTaskPullRequest(organizationId, taskId, {
      number: Number(input.targetKey),
      targetScope: input.targetScope ?? '',
      title: input.title,
      url: input.url,
      originSessionId: input.originSessionId,
      automatic: input.automatic,
    }, by)
    return
  }
  await linkWorkspaceObject(organizationId, taskId, input, by)
}

async function linkWorkspaceObject(organizationId: string, taskId: string, input: TaskLinkWrite, by: Attribution): Promise<boolean> {
  assertTaskKey(taskId)
  const changed = await database().transaction(async (db) => {
    const target = {
      kind: input.kind,
      targetScope: input.targetScope ?? '',
      targetKey: input.targetKey,
    }
    const existing = await db.get(sql`
      SELECT 1 AS present FROM ${resourceLinks}
      WHERE resource_links.organization_id = ${organizationId}
        AND resource_links.source_kind = 'issue' AND resource_links.source_id = ${taskId} AND resource_links.target_kind = ${target.kind}
        AND resource_links.target_scope = ${target.targetScope} AND resource_links.target_key = ${target.targetKey}
    `)
    if (existing) {
      const claimed = input.outputOfSessionId ? false : await claimSessionOutputLink(db, organizationId, taskId, target)
      const pinChanged = input.pinned === undefined
        ? false
        : await setTaskLinkPin(db, organizationId, taskId, target, input.pinned)
      return claimed || pinChanged
    }
    await writeTaskLink(db, organizationId, taskId, input, by)
    return true
  })
  if (changed) emitChanged(taskId, [organizationId])
  return changed
}

export async function linkTaskPullRequest(
  organizationId: string,
  taskId: string,
  input: TaskPullRequestInput,
  by: Attribution,
): Promise<void> {
  assertTaskKey(taskId)
  if (!Number.isSafeInteger(input.number) || input.number <= 0) {
    throw new Error('A task pull request needs a positive integer number.')
  }
  const taskLog = log.child({ taskId, prNumber: input.number })
  const suppliedUrl = input.url?.trim() || null
  taskLog.info('task_pr_link_requested', { hasSuppliedUrl: !!suppliedUrl })
  const lookupCwd = input.targetScope.trim()
  if (!suppliedUrl && !lookupCwd) {
    throw new Error(`Task pull request #${input.number} needs a project before Solus can resolve its URL.`)
  }
  const resolvedUrl = suppliedUrl ?? await resolvePullRequestUrl(lookupCwd, input.number)
  const parsedUrl = parseGitHubPullRequestUrl(resolvedUrl)
  if (!parsedUrl || parsedUrl.number !== input.number) {
    taskLog.error('task_pr_link_url_invalid', { url: resolvedUrl })
    throw new Error(`Task pull request #${input.number} needs its full GitHub pull request URL.`)
  }
  const url = parsedUrl.url
  const targetScope = [
    parsedUrl.baseRepo.host,
    parsedUrl.baseRepo.owner,
    parsedUrl.baseRepo.repo,
  ].join('/').toLowerCase()
  const targetKey = String(input.number)
  const originSessionId = normalizedOptional(input.originSessionId)
  const changed = await database().transaction(async (db) => {
    const existingLink = existingPrLinkRowSchema.nullish().parse(await db.get(sql`
      SELECT resource_links.target_scope, resource_links.url, resource_links.title, resource_links.origin_session_id
      FROM ${resourceLinks}
      WHERE resource_links.organization_id = ${organizationId}
        AND resource_links.source_kind = 'issue' AND resource_links.source_id = ${taskId} AND resource_links.target_kind = 'pr'
        AND resource_links.target_key = ${targetKey}
        AND (LOWER(resource_links.target_scope) = LOWER(${targetScope}) OR LOWER(resource_links.url) = LOWER(${url}))
      LIMIT 1
    `))
    if (existingLink) {
      const { title, originSessionId: nextOriginSessionId } = nextPrLinkIdentity(existingLink, {
        title: input.title,
        originSessionId,
        claimsRow: !input.automatic,
      })
      const needsLinkUpdate = existingLink.target_scope !== targetScope
        || existingLink.url !== url
        || existingLink.title !== title
        || existingLink.origin_session_id !== nextOriginSessionId
      if (needsLinkUpdate) {
        await db.run(sql`
          UPDATE ${resourceLinks}
          SET target_scope = ${targetScope}, url = ${url}, title = ${title}, origin_session_id = ${nextOriginSessionId},
            repository = ${targetScope}, number = ${input.number}
          WHERE resource_links.organization_id = ${organizationId}
            AND resource_links.source_kind = 'issue' AND resource_links.source_id = ${taskId} AND resource_links.target_kind = 'pr'
            AND resource_links.target_scope = ${existingLink.target_scope} AND resource_links.target_key = ${targetKey}
        `)
      }
      return needsLinkUpdate
    }

    await writeTaskLink(db, organizationId, taskId, {
      kind: 'pr',
      targetScope,
      targetKey,
      title: input.title?.trim() || undefined,
      url,
      automatic: input.automatic,
      originSessionId,
    }, by)
    return true
  })
  if (changed) {
    emitChanged(taskId, [organizationId])
    taskLog.info('task_pr_linked', { targetScope, url: parsedUrl.url })
  } else {
    taskLog.debug('task_pr_link_unchanged', { targetScope })
  }
}

export async function unlinkTask(
  actor: Actor,
  taskId: string,
  kind: IssueLinkKind,
  targetKey: string,
  targetScope: string,
  by: Attribution,
): Promise<void> {
  let removed = await database().transaction((db) => deleteTaskLink(db, recordScopeOf(actor.principal), taskId, kind, targetKey, targetScope, by))
  const number = Number(targetKey)
  if (!removed && kind === 'pr' && Number.isSafeInteger(number)) {
    const owners = (await taskSessions(actor, taskId))[taskId] ?? []
    for (const owner of owners) {
      if (owner.role === 'referenced') continue
      if (await unlinkSessionPullRequest(owner.sessionId, targetScope, number)) removed = true
    }
  }
  if (removed) emitChanged(taskId, organizationsIn(recordScopeOf(actor.principal)))
}

export async function linkTaskSession(
  organizationId: string,
  taskId: string,
  sessionId: string,
  role: IssueSessionRole = 'working',
  details: SessionLinkDetails = {},
): Promise<void> {
  const isNewLink = await database().transaction((db) => writeSessionLink(db, organizationId, taskId, sessionId, role, details, Date.now()))
  if (isNewLink && role !== 'referenced') {
    const linkOrganizationId = (await sessionIdentityOf(sessionId))?.organizationId ?? organizationId
    for (const output of await readSessionOutputs(linkOrganizationId, sessionId)) {
      await linkWorkspaceObject(
        linkOrganizationId,
        taskId,
        { ...output, originSessionId: sessionId, outputOfSessionId: sessionId },
        agentAttribution(sessionId),
      ).catch((error) => {
        log.warn('task_session_output_link_failed', {
          taskId,
          sessionId,
          kind: output.kind,
          targetKey: output.targetKey,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }
  }
  emitChanged(taskId, [organizationId])
  emitSessionIssuesChanged(sessionId)
}

export async function unlinkTaskSession(scope: RecordScope, taskId: string, sessionId: string, by: Attribution): Promise<void> {
  const removed = await database().transaction((db) => deleteSessionLink(db, scope, taskId, sessionId, by))
  if (!removed) return
  emitChanged(taskId, organizationsIn(scope))
  emitSessionIssuesChanged(sessionId)
}

export async function linkSessionOutput(
  scope: RecordScope,
  sessionId: string,
  input: Omit<IssueLinkInput, 'automatic' | 'originSessionId'>,
): Promise<string | null> {
  const owners = workingOwnerRowSchema.array().parse(await database().all(sql`
    SELECT resource_links.source_id AS issue_id, resource_links.target_key AS session_id, resource_links.organization_id
    FROM ${resourceLinks}
    WHERE ${scopeClause(scope, sql`resource_links.organization_id`)}
      AND resource_links.source_kind = 'issue' AND resource_links.target_kind = 'session'
      AND resource_links.target_key = ${sessionId}
      AND resource_links.relation = 'works-on' AND resource_links.status = 'active'
    ORDER BY resource_links.created_at, resource_links.source_id
  `))
  if (!owners.length) {
    log.debug('task_for_session_unresolved', { sessionId })
    return null
  }
  for (const owner of owners) {
    await linkWorkspaceObject(
      owner.organization_id,
      owner.issue_id,
      { ...input, originSessionId: sessionId, outputOfSessionId: owner.session_id },
      agentAttribution(sessionId),
    )
  }
  return owners[0]!.issue_id
}

export async function linkWorkingSessionPullRequest(
  actor: Actor,
  taskId: string,
  sessionId: string,
  input: { url: string; title?: string },
  by: Attribution,
): Promise<boolean> {
  const works = ((await taskSessions(actor, taskId))[taskId] ?? []).some((link) =>
    link.role !== 'referenced' && link.sessionId === sessionId)
  if (!works) return false
  await linkSessionPullRequest(sessionId, { ...input, source: 'agent', by })
  return true
}
