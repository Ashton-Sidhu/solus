import type { SessionTitleChangedEvent } from '@solus/contracts/types'
import type { Actor, AgentVia } from '../../admission/actor'
import type { RecordScope } from '../../admission/principal'
import { getIndexedSession, setSessionCustomTitle } from '../../db/session-indexer'
import { emitSessionTasksChanged } from '../../data/tasks/task-sessions'
import { createLogger } from '../../logger'
import type { SessionRuntime } from '../session-runtime'
import type { SessionTitleBroadcaster } from './background-session-title'

const log = createLogger('main', 'session-rename.ts')

export interface SessionRenameRequest {
  sessionId: string
  title: string | null | undefined
  source: SessionTitleChangedEvent['source']
  generatedDescription?: string
  publishEvent: boolean
  actor: Actor
  scope: RecordScope
  via?: AgentVia
}

export async function renameSession(runtime: SessionRuntime, events: SessionTitleBroadcaster, request: SessionRenameRequest): Promise<void> {
  const { sessionId, source, generatedDescription, actor } = request
  const trimmed = request.title?.trim()
  const customTitle = trimmed || null
  const previousTitle = getIndexedSession(sessionId)?.customTitle ?? null
  if (customTitle === previousTitle && !generatedDescription) {
    log.debug('session_rename_unchanged', { sessionId })
    return
  }
  await setSessionCustomTitle(sessionId, customTitle)
  let taskCatalogChanged = false
  try {
    await emitSessionTasksChanged(request.scope, sessionId)
    taskCatalogChanged = true
  } catch (error) {
    log.warn('task_session_metadata_update_failed', { sessionId, error: String(error) })
  }
  if (request.publishEvent) {
    const event: SessionTitleChangedEvent = { sessionId, title: customTitle, source }
    if (generatedDescription) event.generatedDescription = generatedDescription
    await events.broadcast('session.titleChanged', event)
    if (source === 'manual' && (actor.user || request.via) && customTitle !== previousTitle) {
      void runtime.recordActivity({ kind: 'session', id: sessionId }, actor, { kind: 'renamed', title: customTitle ?? '' }, undefined, request.via)
    }
  } else if (!taskCatalogChanged) {
    await emitSessionTasksChanged(request.scope, sessionId)
  }
  log.info('session_renamed', { sessionId, cleared: !trimmed, taskCatalogChanged })
}
