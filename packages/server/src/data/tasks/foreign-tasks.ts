import { pendingOutboxOpsFor, pendingOutboxOpsForDomain } from '../../sync/outbox/outbox-store'
import type {
  OutboxOp,
  TaskCommentOpPayload,
  TaskSetStatusOpPayload,
  WorkCreateOpPayload,
  WorkUpdateOpPayload,
} from '@solus/contracts/outbox-types'
import { ISSUE_COMMENT_AUDIENCES, type IssueLink, type IssueLinkedItemSnapshot, type IssueSnapshot } from '@solus/contracts/task-types'
import { z } from 'zod'
import { attributionSchema } from '@solus/contracts/user'

const workCreatePayloadSchema = z.object({
  issueId: z.string(),
  title: z.string(),
  docType: z.enum(['doc', 'slides', 'artifact']),
  content: z.string(),
  agentProvider: z.string().optional(),
  originSessionId: z.string().optional(),
  cwd: z.string().optional(),
})

const workUpdatePayloadSchema = z.object({
  issueId: z.string(),
  content: z.string(),
  title: z.string().optional(),
  expectedContentVersion: z.number(),
})

const taskCommentPayloadSchema = z.object({
  audience: z.enum(ISSUE_COMMENT_AUDIENCES).optional(),
  body: z.string(),
  author: attributionSchema,
  originSessionId: z.string().optional(),
})

const taskStatusPayloadSchema = z.object({
  status: z.string(),
  actor: attributionSchema.optional(),
})
const statusCategorySchema = z.enum(['open', 'active', 'done'])

const issueIdPayloadSchema = z.object({ issueId: z.string() })


const snapshotsBySession = new Map<string, IssueSnapshot>()

export function setForeignTaskSnapshot(sessionId: string, snapshot: IssueSnapshot | null): void {
  if (!snapshot) {
    snapshotsBySession.delete(sessionId)
    return
  }
  const overlaid = structuredClone(snapshot)
  for (const op of pendingOutboxOpsFor('tasks', snapshot.details.task.id)) {
    applyOpToSnapshot(overlaid, op)
  }
  for (const op of pendingOutboxOpsForDomain('works')) {
    const payload = issueIdPayloadSchema.safeParse(op.payload)
    if (payload.success && payload.data.issueId === snapshot.details.task.id) applyWorkOpToSnapshot(overlaid, op)
  }
  snapshotsBySession.set(sessionId, overlaid)
}

export function foreignTaskFor(sessionId: string | undefined, taskId: string): IssueSnapshot | null {
  if (!sessionId) return null
  const snapshot = snapshotsBySession.get(sessionId)
  return snapshot && snapshot.details.task.id === taskId ? snapshot : null
}

export function foreignLinkedItemsFor(sessionId: string | undefined): IssueLinkedItemSnapshot[] {
  if (!sessionId) return []
  return snapshotsBySession.get(sessionId)?.linked ?? []
}

export function foreignLinkedItemFor<K extends IssueLinkedItemSnapshot['kind']>(
  sessionId: string | undefined,
  kind: K,
  key: string,
  scope?: string,
): Extract<IssueLinkedItemSnapshot, { kind: K }> | null {
  return foreignLinkedItemsFor(sessionId).find(
    (item): item is Extract<IssueLinkedItemSnapshot, { kind: K }> => item.kind === kind && item.key === key && (scope === undefined || item.scope === scope),
  ) ?? null
}

export function foreignTaskLinksFor(sessionId: string | undefined): IssueLink[] {
  if (!sessionId) return []
  return snapshotsBySession.get(sessionId)?.details.links ?? []
}

export function foreignTaskIdFor(sessionId: string | undefined): string | null {
  if (!sessionId) return null
  return snapshotsBySession.get(sessionId)?.details.task.id ?? null
}

export function applyWorkOpToForeignTask(sessionId: string | undefined, op: OutboxOp): void {
  if (!sessionId) return
  const snapshot = snapshotsBySession.get(sessionId)
  if (!snapshot) return
  applyWorkOpToSnapshot(snapshot, op)
}

function applyWorkOpToSnapshot(snapshot: IssueSnapshot, op: OutboxOp): void {
  snapshot.linked ??= []
  const existing = snapshot.linked.find((item): item is Extract<IssueLinkedItemSnapshot, { kind: 'work' }> => item.kind === 'work' && item.key === op.resourceId)
  if (op.name === 'create') {
    const parsed = workCreatePayloadSchema.safeParse(op.payload)
    if (!parsed.success) return
    const payload: WorkCreateOpPayload = parsed.data
    if (existing) return
    snapshot.linked.push({
      kind: 'work',
      key: op.resourceId,
      scope: '',
      title: payload.title,
      workType: payload.docType,
      content: payload.content,
      contentVersion: 1,
    })
    return
  }
  if (op.name === 'update' && existing) {
    const parsed = workUpdatePayloadSchema.safeParse(op.payload)
    if (!parsed.success) return
    const payload: WorkUpdateOpPayload = parsed.data
    if (existing.contentVersion !== payload.expectedContentVersion) return
    if (existing.content !== payload.content) existing.contentVersion = payload.expectedContentVersion + 1
    existing.content = payload.content
    if (payload.title !== undefined) existing.title = payload.title
  }
}

export function clearForeignTaskSnapshot(sessionId: string): void {
  snapshotsBySession.delete(sessionId)
}

export function applyOpToForeignTask(sessionId: string | undefined, op: OutboxOp): void {
  if (!sessionId) return
  const snapshot = snapshotsBySession.get(sessionId)
  if (!snapshot || snapshot.details.task.id !== op.resourceId) return
  applyOpToSnapshot(snapshot, op)
}

function applyOpToSnapshot(snapshot: IssueSnapshot, op: OutboxOp): void {
  if (op.name === 'comment' || op.name === 'comment-with-audience') {
    const parsed = taskCommentPayloadSchema.safeParse(op.payload)
    if (!parsed.success) return
    const payload: TaskCommentOpPayload = parsed.data
    snapshot.details.comments.push({
      id: op.id,
      issueId: snapshot.details.task.id,
      author: payload.author,
      originSessionId: payload.originSessionId ?? op.sessionId ?? null,
      body: payload.body,
      ...(payload.audience && { audience: payload.audience }),
      createdAt: op.recordedAt,
    })
    return
  }
  if (op.name === 'set-status') {
    const parsed = taskStatusPayloadSchema.safeParse(op.payload)
    if (!parsed.success) return
    const payload: TaskSetStatusOpPayload = parsed.data
    const category = statusCategorySchema.safeParse(payload.status.trim().toLowerCase())
    if (category.success) snapshot.details.task.category = category.data
    else snapshot.details.task.state = { name: payload.status, category: snapshot.details.task.state.category }
  }
}
