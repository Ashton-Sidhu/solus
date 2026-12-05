import type { SessionMeta, SessionRecord } from './types'

export function sessionMetaFromRecord(record: SessionRecord): SessionMeta {
  const { delegation, parentSessionId, rootSessionId } = record
  const meta: SessionMeta = {
    provider: record.provider,
    sessionId: record.sessionId,
    ...(record.execution && { execution: record.execution }),
    head: record.head,
    syncedTurn: record.syncedTurn,
    lastRunHostId: record.lastRunHostId,
    runningHostId: record.runningHostId,
    slug: record.slug,
    firstMessage: record.title,
    customTitle: record.customTitle ?? undefined,
    lastTimestamp: new Date(record.lastActivityAt).toISOString(),
    size: record.size,
    cwd: record.cwd ?? '',
    projectPath: record.projectPath,
    serverId: record.runnerHostId ?? undefined,
    isWorktree: record.isWorktree,
    status: record.status,
    model: record.model ?? undefined,
    reasoningEffort: record.reasoningEffort ?? undefined,
    projectRoot: record.projectRoot ?? undefined,
    branch: record.branch ?? undefined,
    delegation: delegation && parentSessionId && rootSessionId
      ? { ...delegation, parentSessionId, rootSessionId }
      : undefined,
    organizationId: record.organizationId,
    publication: record.publication,
  }
  if (record.place) meta.place = record.place
  if (record.startedBy) meta.startedBy = record.startedBy
  if (record.codebaseId) meta.codebaseId = record.codebaseId
  if (record.view?.archivedAt != null) meta.archived = true
  if (record.role && record.role !== 'owner' && record.role !== 'none') meta.shared = true
  return meta
}
