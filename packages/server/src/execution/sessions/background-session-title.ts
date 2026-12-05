import { organizationOfSession } from '../../data/sessions/session-records'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import type { PromptOptions, SessionMeta, SessionGeneratedMetadata, SessionTitleChangedEvent } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { getIndexedSession, setSessionGeneratedTitle } from '../../db/session-indexer'
import { emitSessionTasksChanged } from '../../data/tasks/task-sessions'
import { createLogger } from '../../logger'
import type { SessionRuntime } from '../session-runtime'
import { generateSessionMetadata } from './session-title'

const log = createLogger('main', 'background-session-title')
const naming = new Map<string, Promise<string | null>>()

export interface SessionTitleBroadcaster {
  broadcast(type: 'session.titleChanged', payload: SessionTitleChangedEvent): Promise<unknown>
}

export interface BackgroundSessionTitlePorts {
  read(sessionId: string): SessionMeta | null
  save(sessionId: string, title: string): Promise<boolean>
  generate(runtime: SessionRuntime, prompt: string, cwd: string, request: BackgroundSessionTitleRequest): Promise<SessionGeneratedMetadata | null>
  refresh(sessionId: string): Promise<void>
}

const defaultPorts: BackgroundSessionTitlePorts = {
  read: getIndexedSession,
  save: setSessionGeneratedTitle,
  generate: async (runtime, prompt, cwd, request) => generateSessionMetadata(runtime, prompt, cwd, { sessionId: request.sessionId, ...request.images }, (provider) => runtime.seatForTurn(request.actor, provider), await organizationOfSession(request.sessionId), request.preferences),
  refresh: (sessionId) => emitSessionTasksChanged(ANY_ORGANIZATION, sessionId),
}

export interface BackgroundSessionTitleRequest {
  sessionId: string
  isNewSession?: boolean
  title?: string
  prompt?: string
  images?: Pick<PromptOptions, 'imageAttachments' | 'imageAttachmentRefs'>
  cwd?: string
  preferences?: ExecutionPreferences
  actor?: Actor
}

export function ensureBackgroundSessionTitle(
  runtime: SessionRuntime,
  events: SessionTitleBroadcaster,
  request: BackgroundSessionTitleRequest,
  ports: BackgroundSessionTitlePorts = defaultPorts,
): Promise<string | null> {
  const pending = naming.get(request.sessionId)
  if (pending) return pending
  const run = nameSession(runtime, events, request, ports).finally(() => naming.delete(request.sessionId))
  naming.set(request.sessionId, run)
  return run
}

function generatedMetadata(
  runtime: SessionRuntime,
  request: BackgroundSessionTitleRequest,
  meta: SessionMeta,
  ports: BackgroundSessionTitlePorts,
): Promise<SessionGeneratedMetadata | null> {
  if (request.preferences?.autoRenameSessions === false) return Promise.resolve(null)
  const prompt = request.prompt?.trim() || meta.firstMessage?.trim()
  const cwd = request.cwd || meta.cwd
  if (!prompt || !cwd) return Promise.resolve(null)
  return ports.generate(runtime, prompt, cwd, request)
}

async function nameSession(
  runtime: SessionRuntime,
  events: SessionTitleBroadcaster,
  request: BackgroundSessionTitleRequest,
  ports: BackgroundSessionTitlePorts,
): Promise<string | null> {
  const meta = ports.read(request.sessionId)
  if (!meta || (!request.isNewSession && !meta.delegation && !request.title)) return null
  if (meta.customTitle) return meta.customTitle
  const metadata: Pick<SessionGeneratedMetadata, 'title'> & Partial<SessionGeneratedMetadata> | null =
    request.title ? { title: request.title } : await generatedMetadata(runtime, request, meta, ports)
  if (!metadata) return null
  if (!await ports.save(request.sessionId, metadata.title)) {
    return ports.read(request.sessionId)?.customTitle ?? null
  }
  await ports.refresh(request.sessionId).catch((error) => {
    log.warn('background_session_task_refresh_failed', { sessionId: request.sessionId, error: String(error) })
  })
  const event: SessionTitleChangedEvent = { sessionId: request.sessionId, title: metadata.title, source: 'generated' }
  if (metadata.description) event.generatedDescription = metadata.description
  await events.broadcast('session.titleChanged', event)
  log.info('background_session_named', { sessionId: request.sessionId })
  return metadata.title
}
