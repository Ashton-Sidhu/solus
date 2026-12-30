import type { z } from 'zod'
import type { AgentId, PluginCommandsResult } from '@solus/contracts/types'
import type { TurnSeat } from '../../seats/seat-manager'
import type { AgentBackend } from '../agent-backend'
import type { AgentRunRequest } from '../agent-runner'
import type { AcpInitializeResult, AcpStopReason, AcpToolCall } from './acp-protocol'
import type { AcpAgentLifecycle } from './acp-session-state'
import type { AcpChildCalls, AcpPlanTool, AcpStepsTool, AcpToolNamer } from './acp-turn-normalizer'

type JsonValue = z.core.util.JSONType

export interface AcpAgentLaunch {
  file: string
  args: string[]
  env: NodeJS.ProcessEnv
  connectionKey: string
  workspaceKey?: string
  authMethod: string | null
  tempRoot: string | null
  place?: string
  waitForMcp?(startedAt: number, signal: AbortSignal): Promise<void>
}

export interface AcpAgent extends AcpAgentLifecycle {
  readonly id: AgentId
  readonly label: string
  readonly readUsageLimits?: AgentBackend['readUsageLimits']
  launch(request: Pick<AgentRunRequest, 'seat' | 'providerRuntime' | 'additionalDirectories'> & Partial<Pick<AgentRunRequest, 'persistence' | 'service' | 'bare' | 'cliSkip'>> & { cwd?: string }): AcpAgentLaunch | Promise<AcpAgentLaunch>
  sessionMeta(initializeResult: JsonValue | undefined, systemPrompt: string | undefined): JsonValue | undefined
  readonly nameTool: AcpToolNamer
  isClientRead?(title: string): boolean
  readonly stepsTool?: AcpStepsTool
  readonly planTool?: AcpPlanTool
  failureNotice?(text: string): string | null
  childCalls?(request: AgentRunRequest, threadId: string): AcpChildCalls
  hasThread?(place: string, agentSessionId: string): boolean
  exportSession?(place: string, agentSessionId: string, outDir: string): Promise<Array<{ relativePath: string; path: string }>>
  sessionOfFile?(relativePath: string): string | null
  placeOf?(seat: TurnSeat | undefined): string
  startsDaemon?(toolCall: AcpToolCall): boolean
  isBackgroundCommand?(toolCall: AcpToolCall): boolean
  /** The ACP tool call that started the command with the agent's own task ID. */
  commandOfTask?(place: string, agentSessionId: string, taskId: string): string | null
  isSignInRequired(error: Error): boolean
  isQuestion(toolCallId: string): boolean
  steersWithPrompt(initialize: AcpInitializeResult): boolean
  refusesRuntime?(initialize: AcpInitializeResult): string | null
  executedModel?(request: Pick<AgentRunRequest, 'seat'>, agentSessionId: string): string | undefined
  removeProbeSession?(place: string, agentSessionId: string, cwd: string): Promise<boolean>
  acceptsHttpMcp?(initialize: AcpInitializeResult): boolean
  listCommands(workingDirectory: string, seat: TurnSeat | undefined): PluginCommandsResult
  readonly signInMessage: string
  readonly mcpServerName: string
  readonly deferToolsProxy?: boolean
  watchTurnOutcome?(request: AgentRunRequest, threadId: string): AcpTurnOutcomeCheck
}

export interface AcpTurnFailure {
  message: string
  code: string | null
  usageLimit: { resetsAt: number | null } | null
  continueWith?: string
  sessionBroken?: boolean
}

export interface AcpTurnOutcomeCheck {
  (stopReason: AcpStopReason): AcpTurnFailure | null
  retired?(): AcpTurnFailure | 'completed' | null
  continued?(): AcpTurnOutcomeCheck
}
