import { sessionHistoryReader } from '@solus/client-core/session-history-page'
import { serverConnections } from '@solus/client-core/server-connections'
import type { Message, SessionMeta } from '@solus/contracts/types'
import type { SessionHistoryPage, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { materializeSessionTranscript } from '../workspace/session-transcript'
import { loadArtifactFileBodies, worksArtifactHtmlSources } from '../workspace/artifact-history'
import type { SurfaceContext } from '../app/surface-context.svelte'

export interface SessionRecordPageRequest {
  turnLimit: number
  before?: string
  pendingMessages?: WireSessionLoadMessage[]
  viaParentId?: string
  linkedHostId?: string
}

export interface SessionRecordPage {
  messages: Message[]
  before: string | null
  pendingMessages?: WireSessionLoadMessage[]
}

export async function readSessionRecordPage(workspace: SurfaceContext, serverId: string, meta: SessionMeta, request: SessionRecordPageRequest, initialPage?: SessionHistoryPage): Promise<SessionRecordPage> {
  const ctx = workspace.ctxForDirectory(meta.cwd)
  const api = serverConnections.apiFor(serverId)
  const page = initialPage ?? (request.linkedHostId
    ? (await api.hostsLinkedSessionPage(request.linkedHostId, meta.sessionId, request.before ?? null, request.turnLimit)).page
    : request.viaParentId
    ? await api.sessionLineageHistory(request.viaParentId, meta.sessionId, request.before, request.turnLimit)
    : await sessionHistoryReader.consumeOrLoad(api, undefined, {
    sessionId: meta.sessionId,
    projectPath: meta.projectPath,
    provider: meta.provider,
    turnLimit: request.turnLimit,
    before: request.before,
    }))
  const history = request.pendingMessages?.length ? page.messages.concat(request.pendingMessages) : page.messages
  const result = materializeSessionTranscript(workspace, {
    sessionId: meta.sessionId,
    loadPath: meta.projectPath,
    displayCwd: meta.cwd,
    provider: meta.provider,
    ctx,
    turnLimit: request.turnLimit,
    before: request.before,
    pendingMessages: request.pendingMessages,
    serverId,
  }, page, await loadArtifactFileBodies(worksArtifactHtmlSources(workspace.worksStore), history, serverId))
  return { messages: result.messages, before: result.before ?? null, pendingMessages: result.pendingMessages }
}
