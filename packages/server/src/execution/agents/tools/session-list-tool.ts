import { z } from 'zod'
import { resolveHomePath } from '../../../platform/paths'
import { workspaceToolContext } from '../../../data/workspace/tool-context'
import type { WorkspaceSession } from '@solus/contracts/solus-api/schemas'
import type { WorkspaceSessionQuery } from '@solus/contracts/solus-api/queries'
import type { AgentTool, AgentToolResult } from './agent-tool'
import { findSession, getSessionController, sessionLink } from './session-tools'


const MAX_LIST = 50

const DESCRIPTION =
  "List the user's sessions, newest activity first: this session's project, all_projects, or the sessions parent_session_id started. archived lists the sessions the user archived instead of the active list. Page with cursor. solus_session_search finds a session by its words. Name a session by its link."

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

function sessionRow(session: WorkspaceSession, callerSessionId: string): string {
  const status = getSessionController()?.liveStatus(session.id) ?? session.status
  const title = session.customTitle?.trim() || session.title?.trim() || '(untitled)'
  const link = sessionLink({ provider: session.provider, sessionId: session.id, slug: session.slug, cwd: resolveHomePath(session.cwd ?? session.projectPath), serverId: undefined })
  const self = session.id === callerSessionId ? ' (this session)' : ''
  const archived = session.view?.archivedAt ? ` · archived ${session.view.archivedAt}` : ''
  return `- ${link} ${title}${self} · ${status} · ${session.provider}${session.model ? ` · ${session.model}` : ''} · session id ${session.id} · updated ${session.updatedAt}${archived}`
}

export const listSessionsAgentTool: AgentTool<typeof fields> = {
  name: 'solus_session_list',
  description: DESCRIPTION,
  inputFields: fields,
  requiresApproval: false,
  execute: async (args, context) => listSessions(inputSchema.parse(args), context.sessionId(), resolveHomePath(context.cwd)),
}
