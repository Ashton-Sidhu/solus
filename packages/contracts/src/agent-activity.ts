import { isQuestionTool } from './question-history'

export type AgentActivityKind = 'think' | 'ask' | 'search' | 'read' | 'edit' | 'run' | 'other'

export const KIND_FOR_TOOL = {
  Read: 'read',
  read_file: 'read',
  view_image: 'read',
  NotebookRead: 'read',
  Glob: 'search',
  Grep: 'search',
  WebSearch: 'search',
  WebFetch: 'search',
  Edit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  exec_command: 'run',
} as const satisfies Record<string, AgentActivityKind>

const KIND_BY_TOOL_NAME = new Map<string, AgentActivityKind>(Object.entries(KIND_FOR_TOOL))

export function agentActivityKind(toolName: string | undefined): AgentActivityKind {
  if (!toolName) return 'other'
  if (isQuestionTool(toolName)) return 'ask'
  return KIND_BY_TOOL_NAME.get(toolName) ?? 'other'
}

export type AgentActivity = Exclude<AgentActivityKind, 'ask'> | 'reply'

export function agentActivityOfTool(toolName: string | undefined): AgentActivity | null {
  const kind = agentActivityKind(toolName)
  return kind === 'ask' ? null : kind
}
