import type { SolusAgentToolName } from '@solus/contracts/agent-tools'
import type { AgentTool } from '../agents/tools/agent-tool'
import { readServiceSession } from '../../data/service-runs/service-run-store'
import { keyOf } from '../projects/project-checkouts'
import { isServiceTurnNow } from './service-turns'

export const SERVICE_RUN_TOOLS = [
  'create_work', 'render_artifact',
  'watch_pull_request', 'list_thread_pull_requests',
  'pull_request_read', 'pull_request_list', 'pull_request_create', 'pull_request_update', 'pull_request_respond', 'pull_request_review', 'pull_request_merge',
  'pull_request_guide_read', 'pull_request_guide_write', 'ci_logs', 'ci_rerun',
  'link', 'unlink', 'list_links', 'background_wait', 'solus_checkout_status', 'solus_checkout_move',
] as const satisfies readonly SolusAgentToolName[]

const OFFERED: ReadonlySet<string> = new Set(SERVICE_RUN_TOOLS)

function forOwnSession(tool: AgentTool): AgentTool {
  if (!tool.inputFields || !('session_id' in tool.inputFields || 'threadId' in tool.inputFields)) return tool
  const { session_id: _namesSession, threadId: _namesThread, ...inputFields } = tool.inputFields
  return { ...tool, inputFields, strictInput: true }
}

export function serviceRunRepositoryProblem(sessionId: string | null | undefined, repositoryKey: string | null): string | null {
  const session = sessionId && isServiceTurnNow(sessionId) ? readServiceSession(sessionId) : null
  if (!session || (repositoryKey && session.repositories.includes(keyOf(repositoryKey)))) return null
  return `A service run works only with the repositories of its workspace${repositoryKey ? `, and ${repositoryKey} is not one of them` : ''}.`
}

export function serviceRunTools(tools: readonly AgentTool[]): AgentTool[] {
  return tools.filter(({ name }) => OFFERED.has(name)).map(forOwnSession)
}
