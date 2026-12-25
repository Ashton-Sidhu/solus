import { sameHistoryPage } from '@solus/client-core/session-history-page'
import { sessionHistoryCache } from '@solus/client-core/session-history-cache'
import type { SessionHistoryPage, SessionHistoryPageRequest } from '@solus/contracts/session-history'
import type { Message, Session } from '@solus/contracts/types'
import { materializeSessionTranscript } from './session-transcript'
import type { WorkspaceContext } from './workspace.context.svelte'
import type { SurfaceContext } from '../app/surface-context.svelte'

type SeedWorkspace = Pick<WorkspaceContext, 'sessionFor' | 'ctxFor' | 'eventReducer'> & SurfaceContext

export interface SeededHistoryBox {
  page: SessionHistoryPage | null
}

export function canReusePaintedPage(
  seeded: SessionHistoryPage | null,
  loaded: SessionHistoryPage | null,
  runningTurnStartedAt: number | undefined,
): boolean {
  if (!seeded || !loaded || runningTurnStartedAt !== undefined) return false
  if (!sameHistoryPage(seeded, loaded)) return false
  return !loaded.messages.some((row) =>
    row.role === 'tool'
    && (row.toolName?.endsWith('automation')
      || row.toolName?.endsWith('manage_automations')))
}

export function sameMessageContent(existing: Message, incoming: Message): boolean {
  return existing.role === incoming.role
    && existing.content === incoming.content
    && existing.toolId === incoming.toolId
    && existing.toolName === incoming.toolName
    && existing.toolStatus === incoming.toolStatus
    && sameMessageAttachments(existing, incoming)
}

function sameArtifactBody(existing: Message, incoming: Message): boolean {
  if (!incoming.artifact?.historyHtml) return existing.artifact?.html === incoming.artifact?.html
  return existing.artifact?.kind === 'html' && !!incoming.workRef?.contentVersion
    && existing.workRef?.workId === incoming.workRef.workId
    && existing.workRef?.contentVersion === incoming.workRef.contentVersion
}

function sameMessageAttachments(existing: Message, incoming: Message): boolean {
  return existing.activity?.id === incoming.activity?.id
    && existing.workRef?.workId === incoming.workRef?.workId
    && existing.workRef?.contentVersion === incoming.workRef?.contentVersion
    && sameArtifactBody(existing, incoming)
    && existing.automationRef?.automationId === incoming.automationRef?.automationId
}

export function sameMessagePrefixItem(existing: Message, incoming: Message): boolean {
  return existing.timestamp === incoming.timestamp && sameMessageContent(existing, incoming)
}

function patchMessageEnrichments(existing: Message, next: Message): boolean {
  let changed = false
  if (!sameArtifactBody(existing, next)) {
    existing.artifact = next.artifact
    changed = true
  }
  if (existing.workRef?.workId !== next.workRef?.workId || existing.workRef?.contentVersion !== next.workRef?.contentVersion) {
    existing.workRef = next.workRef
    changed = true
  }
  if (existing.automationRef?.automationId !== next.automationRef?.automationId) {
    existing.automationRef = next.automationRef
    changed = true
  }
  return changed
}

function patchAlignedMessages(target: Message[], incoming: readonly Message[]): boolean | null {
  if (target.length !== incoming.length || target.length === 0) return null
  const aligned = target.every((existing, index) => {
    const next = incoming[index]!
    return existing.role === next.role
      && existing.timestamp === next.timestamp
      && existing.toolId === next.toolId
      && existing.toolName === next.toolName
  })
  if (!aligned) return null
  let changed = false
  for (let index = 0; index < target.length; index++) {
    if (patchMessageEnrichments(target[index]!, incoming[index]!)) changed = true
  }
  return changed
}

export function reconcilePaintedMessages(
  target: Message[],
  incoming: readonly Message[],
  sameSourcePage: boolean,
): boolean {
  if (sameSourcePage) {
    const patched = patchAlignedMessages(target, incoming)
    if (patched !== null) return patched
  }
  let sharedPrefix = 0
  const maxPrefix = Math.min(target.length, incoming.length)
  while (sharedPrefix < maxPrefix && sameMessagePrefixItem(target[sharedPrefix]!, incoming[sharedPrefix]!)) {
    sharedPrefix++
  }
  if (sharedPrefix === target.length && sharedPrefix === incoming.length) return false
  target.splice(sharedPrefix, target.length - sharedPrefix, ...incoming.slice(sharedPrefix))
  return true
}

export interface SeedCachedSessionOptions {
  workspace: SeedWorkspace
  tabId: string
  serverId: string
  request: SessionHistoryPageRequest & { projectPath: string }
  displayCwd: string
  targetSession: Session
  prefetch?: Promise<SessionHistoryPage | undefined>
  requireLoadingHistory?: boolean
  applyMessages(session: Session, messages: Message[]): void
  onApplied?(session: Session, cached: SessionHistoryPage): void
}

export function seedCachedSessionTranscript(options: SeedCachedSessionOptions): SeededHistoryBox {
  const { workspace, tabId, serverId, request, displayCwd, targetSession, requireLoadingHistory, applyMessages, onApplied } = options
  const box: SeededHistoryBox = { page: null }
  const canApply = (session: Session | undefined): session is Session =>
    !!session
    && session === targetSession
    && session.messages.length === 0
    && (!requireLoadingHistory || session.loadingHistory)

  const apply = (cached: SessionHistoryPage | null) => {
    if (!cached || cached.messages.length === 0) return
    const session = workspace.sessionFor(tabId)
    if (!canApply(session)) return
    const built = materializeSessionTranscript(workspace, {
      sessionId: request.sessionId,
      loadPath: request.projectPath,
      displayCwd,
      provider: request.provider,
      ctx: workspace.ctxFor(tabId),
      turnLimit: request.turnLimit,
      serverId,
    }, cached)
    if (!canApply(workspace.sessionFor(tabId))) return
    applyMessages(session, built.messages)
    workspace.eventReducer.rebuildAgentConversations(session)
    session.progress = built.progress
    session.historyTruncated = built.truncated
    session.historyCursor = built.before
    session.historyPendingMessages = built.pendingMessages
    session.loadingHistory = false
    box.page = cached
    onApplied?.(session, cached)
  }

  const cached = sessionHistoryCache.cacheSource(serverId, request)
  if (cached && 'messages' in cached) apply(cached)
  else {
    if (cached) void cached().then(apply, () => null)
    void options.prefetch?.then(page => {
      if (page && page.runningTurnStartedAt === undefined && targetSession.loadingHistory) apply(page)
    })
  }
  return box
}
