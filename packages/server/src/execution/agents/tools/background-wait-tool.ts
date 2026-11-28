import { z } from 'zod'
import type { AgentTool, AgentToolResult } from './agent-tool'
import { getSessionController } from './session-tools'
import type { AgentId } from '@solus/contracts/types'

/**
 * `background_wait` (docs/background-work.md): the agent marks the background
 * shells or Monitors it waits on. Only marked work keeps the session in
 * 'background'; work it leaves running, such as a dev server, does not.
 */

const DESCRIPTION =
  "Set whether a running command holds this session after the prompt ends. For Claude shells and Monitors, call with waiting=true to wait for the result. Codex and Antigravity wait by default. Use waiting=false for a service you intend to leave running. Use waiting=true to restore the wait before the turn ends. For Codex, use the exec_command terminal session ID or command item ID. For Antigravity, use the ACP tool call ID. If an Antigravity ID does not match, the result lists running commands and their IDs for a retry. This does not stop the command. Sub-agents always hold. IDs that do not match come back as unmatched."

const fields = {
  task_ids: z.array(z.string().trim().min(1)).min(1).max(20).describe('The IDs of the background tasks, as shown when each one started.'),
  waiting: z.boolean().optional().describe('false removes the mark. Defaults to true.'),
}
const inputSchema = z.object(fields)

export function awaitBackgroundTasks(input: z.output<typeof inputSchema>, provider: AgentId, sessionId: string | undefined): AgentToolResult {
  if (provider !== 'claude-code' && provider !== 'codex' && provider !== 'antigravity') return { ok: false, text: 'background_wait is unsupported for this provider.' }
  if (!sessionId) return { ok: false, text: 'background_wait needs a calling session, and this session has no id yet.' }
  const result = getSessionController()?.awaitBackgroundTasks?.(sessionId, input.task_ids, input.waiting ?? true)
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
