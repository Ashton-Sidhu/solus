import { z } from 'zod'
import { getHostId } from '../../../admission/auth'
import { resolveHomePath } from '../../../platform/paths'
import { workspaceToolContext } from '../../../data/workspace/tool-context'
import { sessionUrl } from '@solus/contracts/session-link'
import type { WorkspaceSession } from '@solus/contracts/solus-api/schemas'
import type { WorkspaceSessionQuery } from '@solus/contracts/solus-api/queries'
import type { AgentTool, AgentToolResult } from './agent-tool'
import { findSession, getSessionController } from './session-tools'


const MAX_LIST = 50

const DESCRIPTION =
  "List the user's sessions, newest activity first: this session's project, all_projects, or the sessions parent_session_id started. archived lists the sessions the user archived instead of the active list. Page with cursor. solus_session_search finds a session by its words. Each row starts with the session's URL. To show a session to the user, copy that URL whole into your prose, bare or as a Markdown link, never in code: Solus makes it clickable."

const fields = {
  project: z.string().optional().describe('A project path. Defaults to the project of this session.'),
  all_projects: z.boolean().default(false).describe('List the sessions of every project.'),
  parent_session_id: z.string().min(1).optional().describe('List the sessions that this session started, in any project.'),
  archived: z.boolean().default(false).describe('List the sessions that the user archived, not the active list.'),
  limit: z.number().int().min(1).optional().describe(`Max sessions, 1 to ${MAX_LIST}. Defaults to 20.`),
  cursor: z.string().min(1).optional().describe('nextCursor from the last page.'),
}
const inputSchema = z.object(fields)
type ListInput = z.output<typeof inputSchema>

export async function listSessions(input: ListInput, callerSessionId: string | undefined, callerCwd: string | undefined): Promise<AgentToolResult> {
  if (!callerSessionId) return { ok: false, text: 'solus_session_list is unavailable before the calling session is initialized.' }
  const { operations, context } = await workspaceToolContext(callerSessionId)
  const projectPath = input.all_projects || input.parent_session_id ? undefined
    : resolveHomePath(input.project?.trim() || (await findSession(callerSessionId))?.projectPath || callerCwd || '~')
  const query: WorkspaceSessionQuery = { scope: input.archived ? 'archived' : 'list', order: 'activity', limit: Math.min(input.limit ?? 20, MAX_LIST) }
  if (input.cursor) query.cursor = input.cursor
  if (input.parent_session_id) query.parentSessionId = input.parent_session_id
  if (projectPath) {
    query.cwd = projectPath
    query.includeWorktrees = true
  }
  const page = await operations.listSessions(context, query)
  const where = input.parent_session_id ? `started by session ${input.parent_session_id}` : projectPath ? `in ${projectPath}` : 'in every project'
  const kind = input.archived ? 'archived sessions' : 'sessions'
  if (!page.items.length) return { ok: true, text: `No ${kind} ${where}.` }
  const rows = page.items.map((session) => sessionRow(session, callerSessionId))
  const next = page.nextCursor ? `\n\nnextCursor: ${page.nextCursor}` : ''
  return { ok: true, text: `${input.archived ? 'Archived sessions' : 'Sessions'} ${where}, newest activity first:\n\n${rows.join('\n')}${next}` }
}

type ListedSession = Pick<WorkspaceSession, 'id' | 'provider' | 'title' | 'customTitle' | 'slug' | 'cwd' | 'projectPath' | 'runnerHostId' | 'status' | 'model' | 'updatedAt' | 'view'>

export function sessionRow(session: ListedSession, callerSessionId: string): string {
  const status = getSessionController()?.liveStatus(session.id) ?? session.status
  const title = session.customTitle?.trim() || session.title?.trim() || session.slug?.trim() || '(untitled)'
  const awayHostId = session.runnerHostId && session.runnerHostId !== getHostId() ? session.runnerHostId : null
  const url = sessionUrl({
    sessionId: session.id,
    provider: session.provider,
    ...(awayHostId ? { serverId: awayHostId } : { cwd: resolveHomePath(session.cwd ?? session.projectPath) }),
  })
  const self = session.id === callerSessionId ? ' (this session)' : ''
  const archived = session.view?.archivedAt ? ` · archived ${session.view.archivedAt}` : ''
  return `- ${url} ${title}${self} · ${status} · ${session.provider}${session.model ? ` · ${session.model}` : ''} · session id ${session.id} · updated ${session.updatedAt}${archived}`
}

export const listSessionsAgentTool: AgentTool<typeof fields> = {
  name: 'solus_session_list',
  description: DESCRIPTION,
  inputFields: fields,
  requiresApproval: false,
  execute: async (args, context) => listSessions(inputSchema.parse(args), context.sessionId(), resolveHomePath(context.cwd)),
}
