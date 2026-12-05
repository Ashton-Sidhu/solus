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
  threadId: string | null
  agentSessionId: string | null
  child: ChildProcess
  connection: AcpConnection
  waitForMcp?: (signal: AbortSignal) => Promise<void>
  configOptions: AcpConfigOption[]
  steersWithPrompt: boolean
  turn: ActiveTurn | null
  idleTimer: ReturnType<typeof setTimeout> | null
  toolsKey: string
  acceptsTools: boolean
  announcedIntegrations: Set<string>
  isOpen: boolean
  agentWork: AcpAgentWork
  keepsWorking: boolean
  commands: AcpBackgroundCommands
}

export type PendingAnswer =
  | { kind: 'permission' | 'question'; threadId: string; toolName: string; options: AcpPermissionRequest['options']; finish(optionId: string | null): void }
  | { kind: 'form'; threadId: string; toolName: string; finish(answers: Record<string, string> | null): void }
