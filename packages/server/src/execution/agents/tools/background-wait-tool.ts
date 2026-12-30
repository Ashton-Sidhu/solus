import { z } from 'zod'
import type { AgentTool, AgentToolResult } from './agent-tool'
import { getSessionController } from './session-tools'
import type { AgentId } from '@solus/contracts/types'


const DESCRIPTION =
  "Set whether a running command holds this session after the prompt ends. For Claude shells and Monitors, call with waiting=true to wait for the result. Codex and Antigravity wait by default. Use waiting=false for a service you intend to leave running. Use waiting=true to restore the wait before the turn ends. For Codex, use the exec_command terminal session ID or command item ID. For Antigravity, use the task ID, such as task-12 or <conversation>/task-12. With waiting=true it also waits again for a command that an earlier turn left running. If an Antigravity ID does not match, the result lists running commands and their IDs for a retry. This does not stop the command. Sub-agents always hold. IDs that do not match come back as unmatched. Claude only: if only the user can end the command, such as a sign-in that waits for them to open a link, add needs_user_action=true. Tell the user what they must do. Solus marks the task as waiting on them and alerts them. It still wakes you when the command ends."

const fields = {
  task_ids: z.array(z.string().trim().min(1)).min(1).max(20).describe('The IDs of the background tasks, as shown when each one started.'),
  waiting: z.boolean().optional().describe('false removes the mark. Defaults to true.'),
  needs_user_action: z.boolean().optional().describe('Claude only. true when only the user can end the command. Each mark replaces the last one.'),
}
const inputSchema = z.object(fields)

export function awaitBackgroundTasks(input: z.output<typeof inputSchema>, provider: AgentId, sessionId: string | undefined): AgentToolResult {
  if (provider !== 'claude-code' && provider !== 'codex' && provider !== 'antigravity') return { ok: false, text: 'background_wait is unsupported for this provider.' }
  const waiting = input.waiting ?? true
  const needsUserAction = waiting && input.needs_user_action === true
  if (needsUserAction && provider !== 'claude-code') {
    return { ok: false, text: 'needs_user_action is supported only for Claude. Nothing was marked. Tell the user in your message what they must do, then call again without needs_user_action.' }
  }
  if (!sessionId) return { ok: false, text: 'background_wait needs a calling session, and this session has no id yet.' }
  const result = getSessionController()?.awaitBackgroundTasks?.(sessionId, input.task_ids, waiting, needsUserAction)
  if (!result) return { ok: false, text: 'background_wait needs a live session. This run is not one.' }
  return { ok: true, text: JSON.stringify(result) }
}

export const backgroundWaitAgentTool: AgentTool<typeof fields> = {
  name: 'background_wait',
  description: DESCRIPTION,
  inputFields: fields,
  requiresApproval: false,
  execute: async (args, context) => awaitBackgroundTasks(inputSchema.parse(args), context.provider, context.sessionId()),
}
