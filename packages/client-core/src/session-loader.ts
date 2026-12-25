import type { SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { SessionState, SessionView } from '@solus/contracts/session-state'
import type { AgentId } from '@solus/contracts/types'
import { COLD_HISTORY_TURNS, INITIAL_HISTORY_TURNS } from './session-history-page'

export type SessionLoadSource = 'host' | 'cloud'

export interface SessionLoadTarget {
  readonly sessionId: string
  readonly serverId: string
  readonly source: SessionLoadSource
  readonly provider: AgentId
  readonly projectPath?: string
  readonly lastActivityAt?: number
  readonly size?: number
  readonly state?: SessionState | null
  readonly view?: SessionView | null
}

export interface SessionLoadPageOptions {
  readonly allowCold?: boolean
  readonly turnLimit?: number
  readonly replyLayout?: boolean
  readonly promptFiles?: boolean
  readonly turnItems?: boolean
  readonly compactTurns?: boolean
  readonly openSession?: boolean
}

function buildRequest(
  target: SessionLoadTarget,
  turnLimit: number,
  options?: SessionLoadPageOptions,
): SessionHistoryPageRequest {
  const request: SessionHistoryPageRequest = {
    sessionId: target.sessionId,
    provider: target.provider,
    turnLimit,
    deferArtifactHtml: true,
    deferArtifactUpdates: true,
    knownHistoryBlocks: [],
  }
  if (target.source === 'host' && target.projectPath) request.projectPath = target.projectPath
  if (options?.replyLayout) request.replyLayout = true
  if (options?.promptFiles) request.promptFiles = true
  if (options?.compactTurns) request.compactTurns = true
  if (options?.turnItems) request.turnItems = true
  if (options?.openSession && target.source === 'host') request.openSession = true
  return request
}

export function sessionLoadPageRequest(
  target: SessionLoadTarget,
  hasFullPage: (request: SessionHistoryPageRequest) => boolean = () => false,
  options?: SessionLoadPageOptions,
): SessionHistoryPageRequest {
  if (options?.turnLimit !== undefined) return buildRequest(target, options.turnLimit, options)
  const fullRequest = buildRequest(target, INITIAL_HISTORY_TURNS, {
    replyLayout: options?.replyLayout,
    promptFiles: options?.promptFiles,
    turnItems: options?.turnItems,
    compactTurns: options?.compactTurns,
  })
  const turnLimit = options?.allowCold && !hasFullPage(fullRequest)
    ? COLD_HISTORY_TURNS
    : INITIAL_HISTORY_TURNS
  return buildRequest(target, turnLimit, options)
}
