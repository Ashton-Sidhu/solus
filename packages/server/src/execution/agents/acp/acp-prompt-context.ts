import type { AgentRunRequest } from '../agent-runner'
import { childFollowUpInstructions, projectBlock, integrationInstructionBlock, projectInstructionsBlock } from '../runtime-instructions'
import type { ActiveTurn, LiveSession } from './acp-session-state'

export function promptWithContext(live: LiveSession, turn: ActiveTurn, request: AgentRunRequest, hasTools: boolean): string {
  if (request.prompt.trimStart().startsWith('/')) return request.prompt
  const project = projectBlock(request.project, {
    attachFolder: hasTools && request.tools.some(({ name }) => name === 'attach_folder'),
    startSessions: hasTools && request.tools.some(({ name }) => name === 'solus_session_start'),
  })
  const newIntegrations = (request.integrationInstructions ?? []).filter((entry) => !live.announcedIntegrations.has(entry.slug))
  for (const entry of newIntegrations) live.announcedIntegrations.add(entry.slug)
  const has = (name: string) => hasTools && live.acceptsTools && turn.toolsByName.has(name)
  const backgroundWait = has('background_wait')
    ? 'For an Antigravity command you intend to leave running, find Solus background_wait and call it with waiting=false. Use the ACP tool call ID. If your task ID is unmatched, retry with the ACP ID from the running command list in the result.'
    : null
  return [project, projectInstructionsBlock(request.projectInstructions), childFollowUpInstructions(has), backgroundWait, integrationInstructionBlock(newIntegrations), request.prompt].filter(Boolean).join('\n\n')
}
