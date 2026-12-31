import { z } from 'zod'
import { markSessionUnread } from '../../../data/sessions/session-states'
import { sessionIdentityOf } from '../../../data/sessions/session-identity'
import { followSolusApi } from '../../../data/sessions/session-lifecycle'
import { settleFor } from '@solus/contracts/session-state'
import { sessionRecord } from '@solus/contracts/solus-api/records'
import { sessionListContext } from '../../../data/workspace/tool-context'
import { workspaceToolAuthority } from '../../../admission/workspace-tool-authority'
import { actorFor, ownerKeyOf } from '../../../admission/actor'
import type { WorkspaceToolOperations } from '../../../data/workspace/tool-context'
import type { WorkspaceRequestContext } from '../../../admission/workspace-credentials'
import type { AgentTool, AgentToolResult } from './agent-tool'
import { findSession, getSessionController, refusalOf } from './session-tools'


const ACTIONS = ['settle', 'unsettle', 'snooze', 'unsnooze', 'archive', 'unarchive', 'mark_unread', 'rename'] as const

const DESCRIPTION =
  "Organize a session in the user's list (default: this session). settle; unsettle, which also keeps an active session open after its pull request or task ends, until the next message; snooze until snoozed_until, and unsnooze; archive and unarchive (the user's own list); mark_unread; rename with title (empty clears it). A new prompt makes a session active again. Do not settle, snooze, or archive a session with work the user expects."

const fields = {
  action: z.enum(ACTIONS),
  session_id: z.string().optional().describe('The session to organize. Defaults to this session.'),
  snoozed_until: z.iso.datetime({ offset: true }).optional().describe('ISO 8601 wake time, for snooze. Must be in the future.'),
  note: z.string().optional().describe('Why the session is snoozed, shown to the user. For snooze only.'),
  title: z.string().max(500).optional().describe('The new name, for rename. Empty clears it.'),
}
const inputSchema = z.object(fields)
type OrganizeInput = z.output<typeof inputSchema>

export async function organizeSession(input: OrganizeInput, callerSessionId: string | undefined, now = Date.now()): Promise<AgentToolResult> {
  const named = input.session_id?.trim()
  const sessionId = named && named !== callerSessionId ? (await findSession(named))?.sessionId : callerSessionId
  if (!sessionId) {
    return { ok: false, text: named ? `Session ${named} not found.` : 'solus_session_organize needs a session_id: this session has no id yet.' }
  }
  const label = sessionId === callerSessionId ? 'This session' : `Session ${sessionId}`
  if (input.action === 'rename') return renameSession(input.title, callerSessionId, sessionId, label)
  if (input.action === 'mark_unread') return markUnread(sessionId, label)
  const { operations, context, remote } = await sessionListContext(sessionId)
  const home = new SessionHome(operations, context, sessionId, label, remote)
  switch (input.action) {
    case 'settle': return home.setSettled(true)
    case 'unsettle': return home.setSettled(false)
    case 'snooze': return home.snooze(input, now)
    case 'unsnooze': return home.wake()
    case 'archive': return home.setArchived(true)
    case 'unarchive': return home.setArchived(false)
  }
}

async function markUnread(sessionId: string, label: string): Promise<AgentToolResult> {
  const authority = workspaceToolAuthority()
  const personKey = (authority ? ownerKeyOf(actorFor(authority)) : null) ?? (await sessionIdentityOf(sessionId))?.ownerKey
  if (!personKey) return { ok: false, text: `${label} has no person to mark it unread for.` }
  await markSessionUnread(sessionId, personKey)
  return { ok: true, text: `${label} is marked unread.` }
}

async function renameSession(title: string | undefined, callerSessionId: string | undefined, sessionId: string, label: string): Promise<AgentToolResult> {
  const rename = getSessionController()?.renameSession
  if (!rename || !callerSessionId) return { ok: false, text: 'rename is unavailable on this host.' }
  if (title === undefined) return { ok: false, text: 'rename needs title.' }
  const refused = await refusalOf(['setSessionTitle'], sessionId)
  if (refused) return { ok: false, text: refused }
  await rename(callerSessionId, sessionId, title)
  return { ok: true, text: title.trim() ? `${label} is named "${title.trim()}".` : `${label} has no custom name now.` }
}

class SessionHome {
  constructor(
    private readonly operations: WorkspaceToolOperations,
    private readonly context: WorkspaceRequestContext,
    private readonly sessionId: string,
    private readonly label: string,
    private readonly isRemote: boolean,
  ) {}

  async setSettled(isSettled: boolean): Promise<AgentToolResult> {
    const before = await this.isSettled()
    if (before && isSettled) return { ok: true, text: `${this.label} was settled already.` }
    const session = await this.operations.updateSession(this.context, this.sessionId, { settled: isSettled })
    if (this.isRemote && session.organizationId) {
      await followSolusApi(this.sessionId, session.organizationId, { state: sessionRecord(session).state ?? null, ...(!isSettled && { keptOpenAt: Date.now() }) })
    }
    if (isSettled) return { ok: true, text: `${this.label} is settled.` }
    return { ok: true, text: `${this.label} ${before ? 'is active again and ' : ''}stays open until its next message.` }
  }

  async snooze(input: OrganizeInput, now: number): Promise<AgentToolResult> {
    if (!input.snoozed_until) return { ok: false, text: 'snooze needs snoozed_until.' }
    const until = Date.parse(input.snoozed_until)
    if (until <= now) return { ok: false, text: 'snoozed_until must be in the future.' }
    if (await this.isSettled()) {
      return { ok: false, text: `${this.label} is settled. Unsettle it before you snooze it.` }
    }
    await this.operations.updateSession(this.context, this.sessionId, { snoozedUntil: new Date(until).toISOString(), snoozeNote: input.note })
    return { ok: true, text: `${this.label} is snoozed until ${new Date(until).toISOString()}.` }
  }

  async wake(): Promise<AgentToolResult> {
    if ((await this.operations.getSession(this.context, this.sessionId)).view?.snoozedUntil == null) return { ok: true, text: `${this.label} was not snoozed.` }
    await this.operations.updateSession(this.context, this.sessionId, { snoozedUntil: null })
    return { ok: true, text: `${this.label} is awake.` }
  }

  private async isSettled(): Promise<boolean> {
    const session = sessionRecord(await this.operations.getSession(this.context, this.sessionId))
    return settleFor(session.state, session.view).settledAt != null
  }

  async setArchived(isArchived: boolean): Promise<AgentToolResult> {
    const before = (await this.operations.getSession(this.context, this.sessionId)).view?.archivedAt != null
    if (before === isArchived) return { ok: true, text: isArchived ? `${this.label} was archived already.` : `${this.label} was not archived.` }
    await this.operations.updateSession(this.context, this.sessionId, { archived: isArchived })
    return { ok: true, text: isArchived ? `${this.label} is archived.` : `${this.label} is back in the list.` }
  }
}

export const organizeSessionAgentTool: AgentTool<typeof fields> = {
  name: 'solus_session_organize',
  description: DESCRIPTION,
  inputFields: fields,
  requiresApproval: false,
  strictInput: true,
  execute: async (args, context) => organizeSession(inputSchema.parse(args), context.sessionId()),
}
