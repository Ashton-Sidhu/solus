import type { AcpAgentLifecycle } from './acp-session-state'

const SCHEDULE_TITLES = new Set(['Run schedule', 'Running schedule'])
const RUNTIME_FAILURE_LOG = /^[IWEF]\d{4} \d{2}:\d{2}:\d{2}\.\d+ +\d+ (?:local_connection\.py:\d+\] harness stderr: Agent run failed:|server\.py:\d+\] (?:Failed to rebuild agent for session |Agent connection lost for session ))/

export const antigravityLifecycle = {
  promptInactivityMs: 15 * 60_000,
  steersAfterReply: true,
  outlivesPrompt: (toolCall) => !!toolCall.title && SCHEDULE_TITLES.has(toolCall.title),
  isRuntimeFailure: (line) => RUNTIME_FAILURE_LOG.test(line),
} satisfies AcpAgentLifecycle
