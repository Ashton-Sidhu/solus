import { z } from 'zod'
import type { AgentTool, AgentToolContext, AgentToolResult } from './agent-tool'
import type { AgentId } from '@solus/contracts/types'
import { resolveRepoRoot } from '../../../git/git-helpers'
import { pullRequestIdentityOf } from '@solus/contracts/session-pull-requests'
import { parseGitHubPullRequestUrl } from '@solus/contracts/providers'
import { linkSessionPullRequest, unlinkSessionPullRequest } from '../../../data/sessions/session-pull-requests'
import { resolvePullRequestUrl } from '../../../providers/pull-request-url'
import { realpath, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { roleAllows } from '@solus/contracts/permissions'
import { authorize } from '../../../admission/access-policy'
import { ANY_ORGANIZATION, type Principal } from '../../../admission/principal'
import { assertPathInScope } from '../../../data/sessions/guest-path-scope'
import { readStoredRegistration } from '../../../host/host-registration'
import { resolveHomePath } from '../../../platform/paths'
import { workspaceToolContext } from '../../../data/workspace/tool-context'
import { loadAutomation } from '../../../data/automations/automations-store'
import { linkSessionItem, unlinkSessionItem } from '../../../data/sessions/session-links'
import { taskKeyNamed } from '../../../data/tasks/task-store'
import { readOwnSessionArtifacts } from '../../../data/sessions/session-artifacts'
import { linkedAppNamed } from './app-tools'
import type { WorkspaceLinkTarget, WorkspaceSessionLink } from '@solus/contracts/solus-api'
import { linkIdOf } from '@solus/contracts/solus-api/records'
import { toolAgentAttribution } from './agent-attribution'
import { APP_NEEDS_SESSION_ID, findSession } from './session-tools'
import { serviceRunRepositoryProblem } from '../../service-runs/service-run-tools'
import { isServiceTurnNow } from '../../service-runs/service-turns'
import { loadTask } from '../../../data/tasks/task-store'

type ToolHome = Awaited<ReturnType<typeof workspaceToolContext>>

async function sessionLinks({ operations, context }: ToolHome, sessionId: string): Promise<WorkspaceSessionLink[]> {
  const links: WorkspaceSessionLink[] = []
  let cursor: string | undefined
  do {
    const page = await operations.listSessionLinks(context, sessionId, { limit: 200, cursor })
    links.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return links
}

export async function linkCallerItem(ctx: SessionLinkCtx, input: { kind: 'work' | 'automation' | 'file'; target_id?: string; path?: string; title?: string }): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: 'link needs a calling session id.' }
  const home = await workspaceToolContext(sessionId)
  let to: WorkspaceLinkTarget
  let title = input.title
  if (input.kind === 'work') {
    to = { kind: 'work', id: input.target_id?.trim() ?? '' }
  } else if (input.kind === 'file') {
    to = await fileTarget(ctx.cwd, input.path, await executionHostId(home, sessionId), home.context.principal)
    title ??= basename(to.path)
  } else {
    to = { kind: 'automation', id: input.target_id?.trim() ?? '', hostId: await executionHostId(home, sessionId) }
    title ??= (await loadAutomation(to.id))?.name
  }
  await home.operations.createLink(home.context, { from: { kind: 'session', id: sessionId }, to, title })
  return { ok: true, text: `Linked ${input.kind} to this session.` }
}

async function executionHostId(home: ToolHome, sessionId: string): Promise<string> {
  if (home.context.home.kind === 'local') return home.context.home.hostId
  const hostId = readStoredRegistration()?.hostId ?? (await home.operations.getSession(home.context, sessionId)).runnerHostId
  if (!hostId) throw new Error('The execution host has no id yet.')
  return hostId
}

async function fileTarget(cwd: string, named: string | undefined, hostId: string, principal: Principal): Promise<Extract<WorkspaceLinkTarget, { kind: 'file' }>> {
  if (!named?.trim()) throw new Error('link with kind=file requires path.')
  if (await authorize(principal, 'host.files.read', null, { name: 'link' })) throw new Error('File access is not available.')
  const path = await realpath(resolve(resolveHomePath(cwd), resolveHomePath(named.trim())))
  assertPathInScope('readProjectFile', principal, path)
  if (!(await stat(path)).isFile()) throw new Error('The target must be a file.')
  return { kind: 'file', path, hostId }
}

async function changeCallerAppLink(ctx: SessionLinkCtx, change: 'link' | 'unlink', input: { target_id?: string; title?: string }): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: `${change} needs a calling session id.` }
  const home = await workspaceToolContext(sessionId)
  if (home.remote) return { ok: false, text: 'An app cannot be linked to an organization session yet.' }
  const session = await home.operations.getSession(home.context, sessionId)
  if (!roleAllows(session.role, 'edit')) return { ok: false, text: 'This session cannot be edited.' }
  const app = await linkedAppNamed(input.target_id?.trim() ?? '')
  const target = { kind: 'app' as const, targetId: app.id, hostId: await executionHostId(home, sessionId) }
  if (change === 'unlink') {
    await unlinkSessionItem(sessionId, target)
    return { ok: true, text: 'Removed app link from this session.' }
  }
  await linkSessionItem(sessionId, { target, title: input.title ?? app.name }, await toolAgentAttribution(ctx))
  return { ok: true, text: 'Linked app to this session.' }
}

export async function namedPullRequest(projectKey: string, named: string): Promise<{ repository: string; number: number; url: string } | null> {
  const trimmed = named.trim()
  const number = Number(trimmed.replace(/^#/, ''))
  const url = parseGitHubPullRequestUrl(trimmed)?.url
    ?? (Number.isSafeInteger(number) && number > 0 ? await resolvePullRequestUrl(projectKey, number) : null)
  return url ? pullRequestIdentityOf(url) : null
}

async function putSessionPullRequest(
  home: ToolHome, sessionId: string, url: string, title: string | undefined, ctx: SessionLinkCtx, source: 'agent' | 'created' = 'agent',
): Promise<void> {
  if (home.remote && source === 'agent') await linkSessionPullRequest(sessionId, { url, title, source, by: await toolAgentAttribution(ctx) })
  await home.operations.createLink(home.context, { from: { kind: 'session', id: sessionId }, to: { kind: 'pr', url }, title })
  if (source === 'created') await linkSessionPullRequest(sessionId, { url, title, source, by: await toolAgentAttribution(ctx) })
}

export async function linkCallerPullRequest(
  ctx: SessionLinkCtx,
  toolContext: () => ReturnType<typeof workspaceToolContext>,
  projectKey: string,
  input: { target_id?: string; title?: string },
  source: 'agent' | 'created' = 'agent',
): Promise<AgentToolResult> {
  const callerSessionId = ctx.sessionId
  if (!callerSessionId) return { ok: false, text: 'link with kind=pr needs a calling session, and this session has no id yet.' }
  const named = input.target_id?.trim() ?? ''
  const identity = await namedPullRequest(projectKey, named)
  if (!identity) return { ok: false, text: `link could not find pull request "${named}". Pass its number or URL as target_id.` }
  const problem = serviceRunRepositoryProblem(callerSessionId, identity.repository)
  if (problem) return { ok: false, text: problem }
  await putSessionPullRequest(await toolContext(), callerSessionId, identity.url, input.title, ctx, source)
  return { ok: true, text: `Linked pull request #${identity.number} (${identity.repository}) to this session.` }
}

export async function linkCallerPullRequests(
  ctx: SessionLinkCtx,
  toolContext: () => ReturnType<typeof workspaceToolContext>,
  projectKey: string,
  named: readonly string[],
): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: 'link with kind=pr needs a calling session, and this session has no id yet.' }
  const found: PullRequestIdentity[] = []
  const invalid: string[] = []
  for (const name of named) {
    const identity = await namedPullRequest(projectKey, name)
    if (!identity) { invalid.push(name.trim()); continue }
    const problem = serviceRunRepositoryProblem(sessionId, identity.repository)
    if (problem) return { ok: false, text: problem }
    found.push(identity)
  }
  const home = await toolContext()
  const shown = new Set((await home.operations.getSession(home.context, sessionId)).pullRequests.map(link => pullRequestKey(link)))
  const linked: PullRequestIdentity[] = []
  const alreadyLinked: PullRequestIdentity[] = []
  for (const identity of found) {
    const key = pullRequestKey(identity)
    if (shown.has(key)) { alreadyLinked.push(identity); continue }
    shown.add(key)
    await putSessionPullRequest(home, sessionId, identity.url, undefined, ctx)
    linked.push(identity)
  }
  const lines = [`Linked ${countOf(linked.length, 'pull request')} to this session.`]
  if (linked.length) lines.push(`linked: ${byRepository(linked)}`)
  if (alreadyLinked.length) lines.push(`already linked: ${byRepository(alreadyLinked)}`)
  if (invalid.length) lines.push(`invalid (not a pull request number or URL): ${invalid.map(name => JSON.stringify(name)).join(', ')}`)
  return { ok: invalid.length < named.length, text: lines.join('\n') }
}

export async function unlinkCallerPullRequest(
  ctx: SessionLinkCtx,
  toolContext: () => ReturnType<typeof workspaceToolContext>,
  projectKey: string,
  input: { target_id: string },
): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: 'unlink with kind=pr needs a calling session, and this session has no id yet.' }
  const named = input.target_id.trim()
  const identity = await namedPullRequest(projectKey, named)
  if (!identity) return { ok: false, text: `unlink with kind=pr could not find pull request "${named}". Pass its number or URL as target_id.` }
  await removeSessionPullRequest(await toolContext(), sessionId, identity)
  return { ok: true, text: `Removed pull request #${identity.number} (${identity.repository}) from this session.` }
}

const PULL_REQUEST_STATES = ['open', 'closed', 'merged'] as const
type PullRequestState = (typeof PULL_REQUEST_STATES)[number]

export async function unlinkCallerPullRequestsInStates(
  ctx: SessionLinkCtx,
  toolContext: () => ReturnType<typeof workspaceToolContext>,
  states: readonly PullRequestState[],
): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: 'unlink with kind=pr needs a calling session, and this session has no id yet.' }
  const home = await toolContext()
  const links = (await home.operations.getSession(home.context, sessionId)).pullRequests
  const removed = new Map<PullRequestState, PullRequestIdentity[]>()
  let unknown = 0
  for (const link of links) {
    const state = link.missing ? null : link.snapshot?.state ?? null
    if (!state) unknown++
    if (!state || !states.includes(state)) continue
    await removeSessionPullRequest(home, sessionId, link)
    const inState = removed.get(state)
    if (inState) inState.push(link)
    else removed.set(state, [link])
  }
  const count = [...removed.values()].reduce((total, identities) => total + identities.length, 0)
  const lines = [`Removed ${countOf(count, 'pull request')} in state ${states.join(' or ')} from this session.`]
  for (const state of PULL_REQUEST_STATES) {
    const identities = removed.get(state)
    if (identities) lines.push(`${state}: ${byRepository(identities)}`)
  }
  lines.push(`${countOf(links.length - count, 'pull request')} stay linked${unknown ? `, ${unknown} with no synced state` : ''}.`)
  return { ok: true, text: lines.join('\n') }
}

async function removeSessionPullRequest(home: Awaited<ReturnType<typeof workspaceToolContext>>, sessionId: string, identity: PullRequestIdentity): Promise<void> {
  await home.operations.deleteLink(home.context, linkIdOf({ from: { kind: 'session', id: sessionId }, to: { kind: 'pr', url: identity.url } }))
  if (home.remote) await unlinkSessionPullRequest(sessionId, identity.repository, identity.number)
}

type PullRequestIdentity = { repository: string; number: number; url: string }

function pullRequestKey(identity: Pick<PullRequestIdentity, 'repository' | 'number'>): string {
  return `${identity.repository.toLowerCase()}#${identity.number}`
}

function byRepository(identities: readonly PullRequestIdentity[]): string {
  const numbers = new Map<string, number[]>()
  for (const { repository, number } of identities) {
    const list = numbers.get(repository)
    if (list) list.push(number)
    else numbers.set(repository, [number])
  }
  return [...numbers].map(([repository, list]) => `${repository} ${list.map(number => `#${number}`).join(', ')}`).join('; ')
}

async function changeCallerIssueLinks(ctx: SessionLinkCtx, verb: 'link' | 'unlink', named: readonly string[]): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: `${verb} needs a calling session id.` }
  const issueIds: string[] = []
  const invalid: string[] = []
  for (const name of named) {
    const issueId = await taskKeyNamed(name)
    if (!issueId) { invalid.push(name.trim()); continue }
    const problem = verb === 'link' ? serviceRunRepositoryProblem(sessionId, await issueRepositoryOf(issueId)) : null
    if (problem) return { ok: false, text: problem }
    issueIds.push(issueId)
  }
  const home = await workspaceToolContext(sessionId)
  const shown = new Set((await sessionLinks(home, sessionId))
    .flatMap(({ from }) => from.kind === 'issue' ? [from.id] : []))
  const to = { kind: 'session' as const, id: sessionId }
  const changed: string[] = []
  const unchanged: string[] = []
  for (const issueId of issueIds) {
    const from = { kind: 'issue' as const, id: issueId }
    if (verb === 'link') {
      if (shown.has(issueId)) { unchanged.push(issueId); continue }
      shown.add(issueId)
      await home.operations.createLink(home.context, { from, to, role: 'working', originSessionId: sessionId })
    } else {
      if (!shown.has(issueId)) { unchanged.push(issueId); continue }
      shown.delete(issueId)
      await home.operations.deleteLink(home.context, linkIdOf({ from, to }))
    }
    changed.push(issueId)
  }
  const lines = [verb === 'link'
    ? `Linked ${countOf(changed.length, 'issue')} to this session.`
    : `Removed ${countOf(changed.length, 'issue')} from this session.`]
  if (changed.length) lines.push(`${verb === 'link' ? 'linked' : 'removed'}: ${changed.join(', ')}`)
  if (unchanged.length) lines.push(`${verb === 'link' ? 'already linked' : 'not linked'}: ${unchanged.join(', ')}`)
  if (invalid.length) lines.push(`invalid (not an issue key, URL, or reference this host knows): ${invalid.map((name) => JSON.stringify(name)).join(', ')}`)
  return { ok: invalid.length < named.length, text: lines.join('\n') }
}

async function issueRepositoryOf(issueId: string): Promise<string | null> {
  const issue = await loadTask(issueId)
  const url = issue?.providerId === 'github' && issue.url ? URL.parse(issue.url) : null
  const [owner, repo, kind] = url?.pathname.split('/').filter(Boolean) ?? []
  return url && owner && repo && kind === 'issues' ? `${url.host}/${owner}/${repo}` : null
}

const ISSUE_CATEGORIES = ['open', 'active', 'done'] as const
type IssueCategory = (typeof ISSUE_CATEGORIES)[number]

async function unlinkCallerIssuesInStates(ctx: SessionLinkCtx, states: readonly IssueCategory[]): Promise<AgentToolResult> {
  const sessionId = ctx.sessionId
  if (!sessionId) return { ok: false, text: 'unlink with kind=issue needs a calling session, and this session has no id yet.' }
  const home = await workspaceToolContext(sessionId)
  const linked = (await sessionLinks(home, sessionId)).filter(({ from }) => from.kind === 'issue')
  const removed: string[] = []
  let unknown = 0
  for (const item of linked) {
    const state = ISSUE_CATEGORIES.find((category) => category === item.state)
    if (!state) unknown++
    if (!state || !states.includes(state)) continue
    await home.operations.deleteLink(home.context, item.id)
    removed.push(item.reference ?? item.from.id)
  }
  const lines = [`Removed ${countOf(removed.length, 'issue')} in state ${states.join(' or ')} from this session.`]
  if (removed.length) lines.push(`removed: ${removed.join(', ')}`)
  lines.push(`${countOf(linked.length - removed.length, 'issue')} stay linked${unknown ? `, ${unknown} with no known state` : ''}.`)
  return { ok: true, text: lines.join('\n') }
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

const listLinkKind = z.enum(['work', 'automation', 'pr', 'file', 'app', 'issue'])

async function listCallerLinks(ctx: SessionLinkCtx, kind?: z.infer<typeof listLinkKind>): Promise<AgentToolResult> {
  if (!ctx.sessionId) return { ok: false, text: 'list_links needs a calling session id.' }
  const links = await sessionLinks(await workspaceToolContext(ctx.sessionId), ctx.sessionId)
  const lines = links.map(item => ({ ...item, target: item.from.kind === 'issue' ? item.from : item.to })).filter(({ target }) => !kind || target.kind === kind).map(item => {
    const { target } = item
    if (target.kind === 'pr') {
      const identity = pullRequestIdentityOf(target.url)
      return `- pr: #${identity?.number} ${identity?.repository} [${item.state}]${item.title ? ` "${item.title}"` : ''} — ${target.url} (linked by ${item.source})`
    }
    if (target.kind === 'file') return `- file: ${JSON.stringify(target.path)} — ${item.title}`
    if (target.kind === 'work' || target.kind === 'automation') return `- ${target.kind}: ${target.id} — ${item.title}`
    if (target.kind === 'issue') return `- issue: ${item.reference ?? target.id} [${item.state}]${item.title ? ` "${item.title}"` : ''}${item.url ? ` — ${item.url}` : ''} (linked by ${item.source})`
    return ''
  })
  if (!kind || kind === 'app') {
    for (const item of await readOwnSessionArtifacts(ANY_ORGANIZATION, ctx.sessionId)) {
      if (item.kind === 'app') lines.push(`- app: ${item.appId} — ${item.title}`)
    }
  }
  return { ok: true, text: lines.length ? `Links for this session:\n${lines.join('\n')}` : 'No matching links for this session.' }
}

export interface SessionLinkCtx {
  cwd: string
  sessionId?: string
  agentProvider?: AgentId
}

const LINK_DESC =
  "Link an item to this session. Files and images use kind=file and path; others use target_id. Use kind=issue when this session works on a GitHub, Jira or Linear issue; name it by its issue key, its URL, or its reference (owner/repo#12, PROJ-12). A session can have many issues. Link each PR you create or work on immediately. For several PRs or issues, such as a stack or a pasted list, pass them all as target_ids in one call; use target_id for one. Solus updates PR and issue state, and settles the session when its PRs end or all its issues are done. Repeated links are safe."
const UNLINK_DESC =
  "Remove a link from this session, keeping the target. Uses the same inputs as link. To remove every PR in some states, such as all closed or merged PRs, pass kind=pr and states (open, closed, merged) in one call; for issues, pass kind=issue and states (open, active, done). Use target_id for one PR or issue, or target_ids for several issues. Removed PRs stay excluded from automatic linking until explicitly linked again. Missing files use their saved path from list_links."
const LIST_LINKS_DESC =
  "List this session's links, with IDs or paths and last known PR and issue states. Before finishing PR work, use kind=pr and link missing PRs."

const sessionIdField = z.string().trim().min(1).optional()
  .describe('The session to act on. Omit to use this session. An outside app must pass it.')

async function linkCtxFor(named: string | undefined, context: AgentToolContext): Promise<SessionLinkCtx | { error: string }> {
  const callerSessionId = context.sessionId()
  const ctx: SessionLinkCtx = { cwd: resolveHomePath(context.cwd), sessionId: callerSessionId, agentProvider: context.provider }
  if (!named || named === callerSessionId) {
    if (!callerSessionId && context.requesterKey?.()) return { error: APP_NEEDS_SESSION_ID }
    return ctx
  }
  const meta = await findSession(named)
  if (!meta) return { error: `Session ${named} not found.` }
  return { ...ctx, sessionId: meta.sessionId, cwd: resolveHomePath(meta.cwd) }
}

function sessionLinkTool<Fields extends NonNullable<AgentTool['inputFields']>>(
  name: string,
  description: string,
  sessionFields: Fields,
  requiresApproval: boolean,
  run: (input: z.output<z.ZodObject<Fields>>, ctx: SessionLinkCtx) => Promise<AgentToolResult>,
): AgentTool {
  const inputFields = { ...sessionFields, session_id: sessionIdField }
  const schema = z.object(inputFields).strict()
  const named = z.object({ session_id: sessionIdField })
  const fields = z.object(sessionFields)
  return {
    name, description, inputFields, requiresApproval, strictInput: true,
    execute: async (args, context) => {
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, text: `Invalid arguments for ${name}: ${z.prettifyError(parsed.error)}` }
      try {
        const ctx = await linkCtxFor(named.parse(parsed.data).session_id, context)
        if ('error' in ctx) return { ok: false, text: ctx.error }
        return await run(fields.parse(parsed.data), ctx)
      } catch (error) {
        return { ok: false, text: `${name} failed: ${error instanceof Error ? error.message : String(error)}` }
      }
    },
  }
}

export const linkAgentTool = sessionLinkTool('link', LINK_DESC, {
  kind: z.enum(['work', 'automation', 'pr', 'file', 'app', 'issue']).describe('The item to link to this session. Use file for plan files.'),
  target_id: z.string().min(1).optional().describe('The work or automation id, an app\'s slug or id, a pull request number or URL, or an issue key, URL, or reference. Required except for files and target_ids.'),
  target_ids: z.array(z.string().min(1)).min(1).max(200).optional().describe('For kind=pr or kind=issue: several pull requests or issues to link in one call.'),
  path: z.string().min(1).optional().describe('For files: an absolute path on the execution host, or a path relative to this session’s working directory.'),
  title: z.string().optional().describe('Optional label; resolved from the target when omitted.'),
}, true, async (input, ctx) => {
  if (input.target_ids) {
    if (input.kind !== 'pr' && input.kind !== 'issue') return { ok: false, text: 'link accepts target_ids only for kind=pr or kind=issue.' }
    if (input.target_id) return { ok: false, text: `Pass target_id for one ${input.kind} or target_ids for several, not both.` }
    if (input.kind === 'issue') return changeCallerIssueLinks(ctx, 'link', input.target_ids)
    return linkCallerPullRequests(ctx, () => workspaceToolContext(ctx.sessionId), await resolveRepoRoot(ctx.cwd) ?? ctx.cwd, input.target_ids)
  }
  if (input.kind !== 'file' && !input.target_id?.trim()) return { ok: false, text: `link requires target_id for kind=${input.kind}.` }
  if ((input.kind === 'app' || input.kind === 'automation') && ctx.sessionId && isServiceTurnNow(ctx.sessionId)) {
    return { ok: false, text: `A service run cannot link an ${input.kind}.` }
  }
  if (input.kind === 'pr') {
    return linkCallerPullRequest(ctx, () => workspaceToolContext(ctx.sessionId), await resolveRepoRoot(ctx.cwd) ?? ctx.cwd, input)
  }
  if (input.kind === 'app') return changeCallerAppLink(ctx, 'link', input)
  if (input.kind === 'issue') return changeCallerIssueLinks(ctx, 'link', [input.target_id!])
  return linkCallerItem(ctx, { ...input, kind: input.kind })
})

export const listLinksAgentTool = sessionLinkTool('list_links', LIST_LINKS_DESC, {
  kind: listLinkKind.optional().describe('Omit to list all kinds.'),
}, false, async (input, ctx) => listCallerLinks(ctx, input.kind))

export const unlinkAgentTool = sessionLinkTool('unlink', UNLINK_DESC, {
  kind: z.enum(['work', 'automation', 'pr', 'file', 'app', 'issue']).describe('Link kind.'),
  target_id: z.string().min(1).optional().describe('The work or automation id, an app\'s slug or id, a PR number or URL, or an issue key, URL, or reference. Required except for files, target_ids, and states.'),
  target_ids: z.array(z.string().min(1)).min(1).max(200).optional().describe('For kind=issue: several issues to remove in one call.'),
  states: z.array(z.enum([...PULL_REQUEST_STATES, ...ISSUE_CATEGORIES])).min(1).optional().describe('Without target_id: remove every linked PR (open, closed, merged) or issue (open, active, done) whose last known state is one of these. Links with no known state stay.'),
  path: z.string().min(1).optional().describe('Linked file path, absolute or relative to this session’s directory.'),
}, true, async (input, ctx) => {
  if (!ctx.sessionId) return { ok: false, text: 'unlink needs a calling session id.' }
  if (input.target_ids) {
    if (input.kind !== 'issue') return { ok: false, text: 'unlink accepts target_ids only for kind=issue.' }
    if (input.target_id || input.states) return { ok: false, text: 'Pass one of target_id, target_ids, or states.' }
    return changeCallerIssueLinks(ctx, 'unlink', input.target_ids)
  }
  if (input.states) {
    if (input.kind !== 'pr' && input.kind !== 'issue') return { ok: false, text: 'unlink accepts states only for kind=pr or kind=issue.' }
    if (input.target_id) return { ok: false, text: `Pass target_id for one ${input.kind} or states for every ${input.kind} in those states, not both.` }
    if (input.kind === 'issue') {
      const wrong = input.states.filter((state) => !ISSUE_CATEGORIES.some((category) => category === state))
      if (wrong.length) return { ok: false, text: `Issue states are ${ISSUE_CATEGORIES.join(', ')}; not ${wrong.join(', ')}.` }
      return unlinkCallerIssuesInStates(ctx, ISSUE_CATEGORIES.filter((category) => input.states!.includes(category)))
    }
    const wrong = input.states.filter((state) => !PULL_REQUEST_STATES.some((prState) => prState === state))
    if (wrong.length) return { ok: false, text: `Pull request states are ${PULL_REQUEST_STATES.join(', ')}; not ${wrong.join(', ')}.` }
    return unlinkCallerPullRequestsInStates(ctx, () => workspaceToolContext(ctx.sessionId), PULL_REQUEST_STATES.filter((prState) => input.states!.includes(prState)))
  }
  if (input.kind !== 'file' && !input.target_id?.trim()) return { ok: false, text: `unlink requires target_id for kind=${input.kind}.` }
  if (input.kind === 'app') return changeCallerAppLink(ctx, 'unlink', input)
  if (input.kind === 'issue') return changeCallerIssueLinks(ctx, 'unlink', [input.target_id!])
  const home = await workspaceToolContext(ctx.sessionId)
  if (input.kind === 'pr') {
    return unlinkCallerPullRequest(ctx, async () => home, await resolveRepoRoot(ctx.cwd) ?? ctx.cwd, { target_id: input.target_id! })
  }
  let target: WorkspaceLinkTarget
  if (input.kind === 'work') {
    target = { kind: 'work', id: input.target_id!.trim() }
  } else {
    const hostId = await executionHostId(home, ctx.sessionId)
    if (input.kind === 'file') {
      if (!input.path?.trim()) return { ok: false, text: 'unlink with kind=file requires path.' }
      const resolved = resolve(resolveHomePath(ctx.cwd), resolveHomePath(input.path.trim()))
      const path = await realpath(resolved).catch(() => resolved)
      target = { kind: 'file', path, hostId }
    } else {
      target = { kind: 'automation', id: input.target_id!.trim(), hostId }
    }
  }
  await home.operations.deleteLink(home.context, linkIdOf({ from: { kind: 'session', id: ctx.sessionId }, to: target }))
  return { ok: true, text: `Removed ${input.kind} link from this session.` }
})
