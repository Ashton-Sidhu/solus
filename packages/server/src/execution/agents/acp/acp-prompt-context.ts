import type { AgentRunRequest } from '../agent-runner'
import { childFollowUpInstructions, projectBlock, integrationInstructionBlock, projectInstructionsBlock } from '../runtime-instructions'
import type { ActiveTurn, LiveSession } from './acp-session-state'

export const BACKGROUND_COMMAND_INSTRUCTIONS = 'For an Antigravity command you intend to leave running, find Solus background_wait and call it with waiting=false and its task ID, such as task-12. To wait again for a command that an earlier turn left running, call it with waiting=true and that task ID, then end your turn. If a task ID is unmatched, the command ended or belongs to a subagent.'

export function promptWithContext(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest, hasTools: boolean): string {
  if (request.prompt.trimStart().startsWith('/')) return request.prompt
  const project = projectBlock(request.project, {
    attachFolder: hasTools && request.tools.some(({ name }) => name === 'attach_folder'),
    startSessions: hasTools && request.tools.some(({ name }) => name === 'solus_session_start'),
  })
  const newIntegrations = (request.integrationInstructions ?? []).filter((entry) => !live.announcedIntegrations.has(entry.slug))
  for (const entry of newIntegrations) live.announcedIntegrations.add(entry.slug)
  const has = (name: string) => hasTools && live.acceptsTools && turn.toolsByName.has(name)
  const backgroundWait = has('background_wait') ? BACKGROUND_COMMAND_INSTRUCTIONS : null
  return [project, projectInstructionsBlock(request.projectInstructions), childFollowUpInstructions(has), backgroundWait, integrationInstructionBlock(newIntegrations), request.prompt].filter(Boolean).join('\n\n')
}
