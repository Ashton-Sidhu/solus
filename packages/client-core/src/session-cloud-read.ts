import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { SessionTurnDiff } from '@solus/contracts/session-repositories'
import type { HostApi } from './host-api'
import { ApiRequestError } from './sdk/solus-api'
import { rpcErrorCode, TransportDisconnectedError } from './rpc-error'
import type { SessionCloudHead, SessionHostTurn } from './session-heads'
import { INITIAL_HISTORY_TURNS, type SessionHistoryReader } from './session-history-page'


export type SessionCloudReadSource =
  | 'cloud'
  | 'not-signed-in'

export interface SessionCloudReadSourceInput {
  hasStarted: boolean
  hasHostRows: boolean
  isSignedIn: boolean
  runServerId: string
  isRunHostAway: boolean
  isHostReadUnavailable?: boolean
  runTurn: SessionHostTurn | undefined
  cloud: SessionCloudHead | null | undefined
}

export function sessionCloudReadSource(input: SessionCloudReadSourceInput): SessionCloudReadSource | null {
  if (!input.hasStarted || input.hasHostRows) return null
  if (!input.isRunHostAway && !input.isHostReadUnavailable) {
    const { cloud, runTurn } = input
    if (!cloud?.head || cloud.syncedTurn <= 0 || cloud.lastRunServerId === input.runServerId) return null
    return runTurn && runTurn.syncedTurn > 0 ? null : 'cloud'
  }
  return input.isSignedIn ? 'cloud' : 'not-signed-in'
}

export interface SessionCloudReadFailure {
  cause: 'connection' | 'sign-in' | 'unknown'
  code: string | null
}

const SIGN_IN_CODES = new Set(['unauthenticated', 'UNAUTHORIZED', 'UNAUTHENTICATED', 'AUTH_REQUIRED'])

export function sessionCloudReadFailure(error: Error): SessionCloudReadFailure {
  if (error instanceof TransportDisconnectedError) return { cause: 'connection', code: error.code }
  if (error instanceof ApiRequestError) {
    return { cause: error.status === 401 || SIGN_IN_CODES.has(error.code) ? 'sign-in' : 'unknown', code: error.code }
  }
  const code = rpcErrorCode(error) ?? null
  return { cause: code && SIGN_IN_CODES.has(code) ? 'sign-in' : 'unknown', code }
}

export type SessionCloudReadStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; failure: SessionCloudReadFailure }

export interface SessionCloudReadProgress {
  status: 'loading' | 'ready' | 'error'
  failure: SessionCloudReadFailure | null
  hasNewerRows: boolean
}

export type SessionCloudReadView =
  | { kind: 'not-signed-in' }
  | { kind: 'sync-off' }
  | { kind: 'not-in-cloud' }
  | { kind: 'loading' }
  | { kind: 'error'; failure: SessionCloudReadFailure }
  | { kind: 'ready' }
  | { kind: 'stale'; reason: 'host-online' | 'newer-rows' }

export interface SessionCloudReadViewInput {
  source: SessionCloudReadSource | null
  read: SessionCloudReadProgress | null
  messageCount: number
  isTurnLive: boolean
  liveServerId?: string | null
  isCloudSyncOn?: boolean | null
}

export function sessionCloudReadView(input: SessionCloudReadViewInput): SessionCloudReadView | null {
  const { source, read } = input
  if (source === null) {
    return read && input.messageCount > 0 && !input.isTurnLive ? { kind: 'stale', reason: 'host-online' } : null
  }
  if (source === 'not-signed-in') return { kind: 'not-signed-in' }
  if (!read || read.status === 'loading') return { kind: 'loading' }
  if (read.status === 'error') return { kind: 'error', failure: read.failure ?? { cause: 'unknown', code: null } }
  if (input.liveServerId && input.messageCount > 0 && !input.isTurnLive) return { kind: 'stale', reason: 'host-online' }
  if (read.hasNewerRows && !input.isTurnLive) return { kind: 'stale', reason: 'newer-rows' }
  if (input.messageCount === 0) return { kind: input.isCloudSyncOn === false ? 'sync-off' : 'not-in-cloud' }
  return { kind: 'ready' }
}

export type SessionCloudPageRequest = Pick<
  SessionHistoryPageRequest,
  'sessionId' | 'provider' | 'before' | 'throughEntryId' | 'find' | 'replyLayout' | 'promptFiles' | 'turnItems' | 'compactTurns' | 'workKeys'
> & { turnLimit?: number }

export function cloudHistoryPageRequest(request: SessionCloudPageRequest): SessionHistoryPageRequest {
  const isFirstPage = !request.before && !request.throughEntryId && !request.find
  const fullRequest: SessionHistoryPageRequest = {
    ...request,
    turnLimit: request.turnLimit ?? INITIAL_HISTORY_TURNS,
    deferArtifactHtml: true,
    deferArtifactUpdates: true,
  }
  if (isFirstPage) fullRequest.knownHistoryBlocks = []
  return fullRequest
}

export async function readSessionCloudPage(
  api: Pick<HostApi, 'loadSessionPage'>,
  request: SessionCloudPageRequest,
  cached?: { reader: Pick<SessionHistoryReader, 'open'> & Partial<Pick<SessionHistoryReader, 'consumeOrLoad'>>; serverId: string },
): Promise<SessionHistoryPage> {
  try {
    const fullRequest = cloudHistoryPageRequest(request)
    if (cached && !request.before && !request.throughEntryId && !request.find) {
      return cached.reader.consumeOrLoad
        ? await cached.reader.consumeOrLoad(api, cached.serverId, fullRequest)
        : await cached.reader.open(api, cached.serverId, fullRequest)
    }
    return await api.loadSessionPage(fullRequest)
  } catch (error) {
    if (error instanceof Error && rpcErrorCode(error) === 'FORBIDDEN') return { messages: [], before: null }
    throw error
  }
}

export type SessionTurnDiffView =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'no-change' }
  | SessionTurnDiff

export async function readSessionTurnDiff(api: Pick<HostApi, 'sessionTurnDiff'>, sessionId: string, turnIndex: number): Promise<SessionTurnDiff> {
  try { return await api.sessionTurnDiff(sessionId, turnIndex) }
  catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return { status: 'not-available' }
    throw error
  }
}
