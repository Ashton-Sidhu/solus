import type { ChildProcess } from 'node:child_process'
import type { PermissionMode } from '@solus/contracts/types'
import type { RunHandle } from '../agent-backend'
import type { TurnHistory } from '../kept-history'
import type { AgentTool } from '../tools/agent-tool'
import type { AcpAgentWork } from './acp-agent-work'
import type { AcpBackgroundCommands } from './acp-background-commands'
import type { AcpConnection } from './acp-connection'
import type { AcpPrompt } from './acp-prompt'
import type { AcpConfigOption, AcpPermissionRequest } from './acp-protocol'
import type { AcpTurnNormalizer } from './acp-turn-normalizer'

export interface ActiveTurn {
  handle: RunHandle
  permissionMode: PermissionMode
  unattended: boolean
  readableRoots: string[]
  toolsByName: ReadonlyMap<string, AgentTool>
  normalizer: AcpTurnNormalizer
  history: TurnHistory
  prompt: AcpPrompt
  releasedCommands: Set<string>
}

export interface LiveSession {
  key: string
  workspaceKey?: string
  /** The Solus thread: the id of the agent session that started it. */
  threadId: string | null
  /** The agent session in this connection's place, which every ACP message names. */
  agentSessionId: string | null
  child: ChildProcess
  connection: AcpConnection
  /** Waits for the profile tools of this process before it receives its first prompt. */
  waitForMcp?: (signal: AbortSignal) => Promise<void>
  configOptions: AcpConfigOption[]
  steersWithPrompt: boolean
  turn: ActiveTurn | null
  idleTimer: ReturnType<typeof setTimeout> | null
  /** Enabled tool names published in `tools/list` when this connection opened. */
  toolsKey: string
  acceptsTools: boolean
  /** MCP server slugs whose instructions this connection has already received. */
  announcedIntegrations: Set<string>
  /** Set once the session is open: an update before that is a replay of its history. */
  isOpen: boolean
  /** What the agent did with no turn, until the turn that wakes the session takes it. */
  agentWork: AcpAgentWork
  /** The agent left work running that replies later (a daemon schedule): the connection does not close when idle. */
  keepsWorking: boolean
  commands: AcpBackgroundCommands
}

/** A request waiting on a person: a choice among the agent's options, or a form's answers by field. Null finishes it as cancelled. */
export type PendingAnswer =
  | { kind: 'permission' | 'question'; threadId: string; toolName: string; options: AcpPermissionRequest['options']; finish(optionId: string | null): void }
  | { kind: 'form'; threadId: string; toolName: string; finish(answers: Record<string, string> | null): void }
