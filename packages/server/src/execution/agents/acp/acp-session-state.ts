import type { AcpTerminalState } from './acp-terminal-state'
import type { ChildProcess } from 'node:child_process'
import type { PermissionMode } from '@solus/contracts/types'
import type { RunHandle } from '../agent-backend'
import type { AgentRunRequest } from '../agent-runner'
import type { TurnHistory } from '../kept-history'
import type { AgentTool } from '../tools/agent-tool'
import type { AcpTurnFailure, AcpTurnOutcomeCheck } from './acp-agent'
import type { AcpAgentWork } from './acp-agent-work'
import type { AcpBackgroundCommands } from './acp-background-commands'
import type { AcpConnection, AcpRequestError } from './acp-connection'
import type { AcpPrompt, AcpSteerOrder } from './acp-prompt'
import type { AcpAgentReport } from './acp-agent-report'
import type { AcpConfigOption, AcpPermissionRequest, AcpPromptCapabilities, AcpSessionSetupResult, AcpStopReason, AcpToolCall } from './acp-protocol'
import type { AcpTurnNormalizer } from './acp-turn-normalizer'
import type { AcpChildCards } from './acp-child-cards'
import type { AcpChildStep } from './acp-child-sessions'
import type { AcpV2Session } from './acp-v2-session'

export interface AcpAgentLifecycle {
  readonly promptInactivityMs?: number
  readonly steersAfterReply?: boolean
  outlivesPrompt?(toolCall: AcpToolCall): boolean
  isRuntimeFailure?(stderrLine: string): boolean
  isLostSession?(error: AcpRequestError): boolean
  hasPendingReply?(request: AgentRunRequest, agentSessionId: string): boolean
}

export interface TurnEnd {
  stopReason: AcpStopReason
  stopped: boolean
  failure: AcpTurnFailure | null
  broken: Error | null
}

export interface PromptRun {
  outcome: AcpTurnOutcomeCheck | undefined
  retired: AcpTurnFailure | 'completed' | null | undefined
  capture: boolean
}

export interface ActiveTurn {
  handle: RunHandle
  permissionMode: PermissionMode
  unattended: boolean
  cwd: string
  readableRoots: string[]
  readableFiles: string[]
  nativeAuto: boolean
  activityAt: number
  compactionStartedAt?: number
  toolsByName: ReadonlyMap<string, AgentTool>
  normalizer: AcpTurnNormalizer
  childCards: AcpChildCards | null
  history: TurnHistory
  prompt: AcpPrompt
  steers: AcpSteerOrder
  releasedCommands: Set<string>
  /** Commands from an earlier turn that this turn waits for again. */
  rewaitedCommands: Set<string>
}

export interface LiveSession {
  owner?: { sessionId: string; personKey?: string }
  key: string
  workspaceKey?: string
  place?: string
  threadId: string | null
  agentSessionId: string | null
  child: ChildProcess
  connection: AcpConnection
  v2: AcpV2Session | null
  waitForMcp?: (signal: AbortSignal) => Promise<void>
  configOptions: AcpConfigOption[]
  modes: AcpSessionSetupResult['modes']
  promptCapabilities: AcpPromptCapabilities | undefined
  report: AcpAgentReport
  handoffFiles: string[]
  steersWithPrompt: boolean
  turn: ActiveTurn | null
  idleTimer: ReturnType<typeof setTimeout> | null
  toolsKey: string
  acceptsTools: boolean
  announcedIntegrations: Set<string>
  isOpen: boolean
  agentWork: AcpAgentWork
  heldSteps: AcpChildStep[]
  daemons: Set<string>
  terminals?: AcpTerminalState
  commands: AcpBackgroundCommands
}

export type PendingAnswer =
  | { kind: 'permission' | 'question'; threadId: string; toolName: string; options: AcpPermissionRequest['options']; finish(optionId: string | null): void }
  | { kind: 'form'; threadId: string; toolName: string; finish(answers: Record<string, string> | null): void }
