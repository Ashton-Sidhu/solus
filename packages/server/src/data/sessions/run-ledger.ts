import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
import { z } from 'zod'
import { promptFileRefSchema, promptImageRefSchema } from '../assets/attachment-store'
import type { PromptOptions, SessionRunInput } from '@solus/contracts/types'
import { queueAttachmentSchema, queuedComposerSchema } from '@solus/contracts/session-queue'
import { userSchema } from '@solus/contracts/user'
import { getDb, withTx } from '../../db'
import { asyncQuestionStore } from './async-questions'
import { agentIdSchema } from '@solus/contracts/types'
import { hostRunSchema, runErrorSchema, runResultSchema } from '@solus/contracts/service-runs'


const inputFields = z.object({
  provider: agentIdSchema, agentSessionId: z.string().nullable(),
  workingDirectory: z.string(), projectPath: z.string(), model: z.string(), preferredModel: z.string().nullable(),
  forked: z.boolean(),
  contextWindow: z.number().nullable(), fastMode: z.boolean(), extraInstructions: z.string(),
  permissionMode: z.enum(['supervised', 'accept-edits', 'auto', 'full-access', 'plan']),
  reasoningEffort: reasoningEffortSchema,
  rateLimitBehavior: z.enum(['ask', 'queue', 'continue', 'stop']), worktreeBaseBranch: z.string().nullable(),
})
const optionFields = z.object({
  prompt: z.string(), displayPrompt: z.string().optional(), clientPromptId: z.string().optional(),
  imageAttachments: z.array(z.object({ mimeType: z.string(), dataUrl: z.string() })).optional(),
  imageAttachmentRefs: z.array(promptImageRefSchema).optional(),
  fileAttachmentRefs: z.array(promptFileRefSchema).optional(),
  queueAttachments: z.array(queueAttachmentSchema).optional(),
  queueComposer: queuedComposerSchema.optional(),
})

export const savedRunInputSchema = z.custom<SessionRunInput>((value) => inputFields.safeParse(value).success)
const savedOptions = z.custom<PromptOptions>((value) => optionFields.safeParse(value).success)

export const savedQueueEntrySchema = z.object({
  automationId: z.string().optional(),
  queueId: z.string(), sessionId: z.string(), prompt: z.string(), enqueuedAt: z.number(),
  reason: z.enum(['busy', 'rate_limit']), revision: z.number().int().nonnegative(),
  held: z.boolean(), error: z.string().optional(),
  input: savedRunInputSchema, requestedInput: savedRunInputSchema.optional(), options: savedOptions, author: userSchema.optional(),
  sourceSessionId: z.string().optional(), rateLimitSessionId: z.string().optional(),
  releaseAt: z.number().optional(), rateLimitType: z.string().optional(), runId: z.string().optional(),
  exchangeIds: z.array(z.string()).optional(),
  reportExchangeIds: z.array(z.string()).optional(),
  started: z.boolean().optional(),
  hasEditedModel: z.boolean().optional(),
})
export type SavedQueueEntry = z.infer<typeof savedQueueEntrySchema>

export const restartRunSchema = z.object({
  sessionId: z.string(), runId: z.string(), input: savedRunInputSchema,
  state: z.enum(['starting', 'running', 'background', 'awaiting_input', 'delivering']),
  author: userSchema.nullable(),
  authority: z.enum(['owner', 'host']),
  issueId: z.string().optional(),
  queueId: z.string().optional(),
  clientPromptId: z.string().optional(),
  prompt: z.string(),
  options: savedOptions.optional(),
  backgroundTools: z.array(z.object({ toolId: z.string(), name: z.string() })).max(32),
  moreToolsRunning: z.boolean().optional(),
})
export type RestartRun = z.infer<typeof restartRunSchema>

const deliveryStateSchema = z.enum(['pending', 'queued', 'accepted', 'disposed'])
export type DeliveryState = z.infer<typeof deliveryStateSchema>

const exchangeFields = {
  exchangeId: z.string(), kind: z.enum(['create', 'independent', 'prompt']),
  senderSessionId: z.string(), targetSessionId: z.string(), targetHostId: z.string().optional(),
  provider: agentIdSchema, notify: z.boolean(), reportsAlone: z.boolean().optional(),
  state: z.enum(['dispatched', 'queued', 'running', 'awaiting_input', 'rate_limited', 'waiting_for_children', 'settled']),
  runId: z.string().optional(), parentExchangeIds: z.array(z.string()),
  fingerprint: z.string().optional(), disposition: z.enum(['started', 'steered', 'queued']).optional(),
  dispatchedAt: z.number(), settledAt: z.number().optional(),
  outcome: z.enum(['completed', 'failed', 'interrupted']).optional(),
  outputsText: z.string(),
  reportText: z.string().optional(),
  deliveryState: deliveryStateSchema.optional(),
  deliveryQueueId: z.string().optional(),
}
const runEndSchema = runResultSchema.pick({ structured: true }).partial().extend({
  endedAt: z.number().optional(),
  error: runErrorSchema.optional(),
})
export const runFactsSchema = z.discriminatedUnion('kind', [
  runEndSchema.extend({
    kind: z.literal('service'), claim: z.number().int(), version: z.number().int(), reportAt: z.number(), sent: z.number().int(),
    traceIds: z.array(z.string()),
  }),
  runEndSchema.extend({
    kind: z.literal('person'), idempotencyKey: z.string(), requestHash: z.string(),
    externalId: z.string().nullable(), sessionCreated: z.boolean(),
    asked: hostRunSchema.pick({ workspace: true, agent: true, limits: true, metadata: true }),
    cancelRequested: z.boolean(), startedAt: z.number().optional(),
  }),
])
export type RunFacts = z.infer<typeof runFactsSchema>

export const savedExchangeSchema = z.object({
  ...exchangeFields,
  run: runFactsSchema.optional(),
  reply: z.string().optional(),
})
export type SavedExchange = z.infer<typeof savedExchangeSchema>

const CLOSED_RECEIPT_MS = 30 * 86_400_000

export class RunLedger {
  readonly activeRuns: ActiveRuns
  private readonly reportsQueuedListeners: Array<(exchangeIds: string[], queueId: string) => void> = []

  constructor() {
    this.activeRuns = new ActiveRuns()
  }

  onReportsQueued(listener: (exchangeIds: string[], queueId: string) => void): void {
    this.reportsQueuedListeners.push(listener)
  }

  loadQueue(): SavedQueueEntry[] {
    return getDb().prepare('SELECT payload FROM run_queue ORDER BY session_id, position').all()
      .map((row) => savedQueueEntrySchema.parse(JSON.parse(z.object({ payload: z.string() }).parse(row).payload)))
  }

  saveQueue(sessionId: string, entries: readonly SavedQueueEntry[]): void {
    const queued: Array<{ exchangeIds: string[]; queueId: string }> = []
    withTx(() => {
      const db = getDb()
      const now = Date.now()
      db.prepare('DELETE FROM run_queue WHERE session_id = ?').run(sessionId)
      entries.forEach((entry, position) => {
        db.prepare('INSERT INTO run_queue(queue_id, session_id, position, payload, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(entry.queueId, sessionId, position, JSON.stringify(entry), now)
        if (entry.started) return
        const exchangeIds = (entry.reportExchangeIds ?? []).filter((exchangeId) => Number(db.prepare(`UPDATE run_exchanges
          SET delivery_state = 'queued', delivery_queue_id = ?, updated_at = ?
          WHERE exchange_id = ? AND delivery_state IN ('pending', 'queued') AND delivery_queue_id IS NOT ?`)
          .run(entry.queueId, now, exchangeId, entry.queueId).changes) > 0)
        if (exchangeIds.length) queued.push({ exchangeIds, queueId: entry.queueId })
      })
    })
    for (const { exchangeIds, queueId } of queued) {
      for (const listener of this.reportsQueuedListeners) listener(exchangeIds, queueId)
    }
  }

  loadExchanges(now = Date.now()): SavedExchange[] {
    const db = getDb()
    db.prepare(`DELETE FROM run_exchanges WHERE state = 'settled' AND delivery_state IN ('accepted', 'disposed')
      AND COALESCE(settled_at, updated_at) < ?`).run(now - CLOSED_RECEIPT_MS)
    asyncQuestionStore.pruneSettled(now)
    return db.prepare('SELECT payload, delivery_state, delivery_queue_id, report, reply FROM run_exchanges ORDER BY rowid').all().map((row) => {
      const columns = z.object({
        payload: z.string(), delivery_state: z.string().nullable(), delivery_queue_id: z.string().nullable(),
        report: z.string().nullable(), reply: z.string().nullable(),
      }).parse(row)
      return savedExchangeSchema.parse({
        ...JSON.parse(columns.payload),
        deliveryState: columns.delivery_state ?? undefined, deliveryQueueId: columns.delivery_queue_id ?? undefined,
        reportText: columns.report ?? undefined, reply: columns.reply ?? undefined,
      })
    })
  }

  saveExchanges(records: readonly SavedExchange[]): void {
    const parsed = records.map((record) => savedExchangeSchema.parse(record))
    withTx(() => { for (const record of parsed) writeExchange(record) })
  }
}

export class ActiveRuns {
  private readonly runs = new Map<string, { run: RestartRun; payload: string }>()

  constructor() { this.reload() }

  list(): RestartRun[] {
    return Array.from(this.runs.values(), ({ run }) => structuredClone(run))
  }

  get(sessionId: string): RestartRun | undefined {
    const saved = this.runs.get(sessionId)
    return saved ? structuredClone(saved.run) : undefined
  }

  save(run: RestartRun): void {
    const parsed = restartRunSchema.parse(run)
    const payload = JSON.stringify(parsed)
    if (this.runs.get(run.sessionId)?.payload === payload) return
    getDb().prepare(`INSERT INTO runs(session_id, run_id, state, payload, updated_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET
      run_id = excluded.run_id, state = excluded.state, payload = excluded.payload, updated_at = excluded.updated_at`)
      .run(run.sessionId, run.runId, run.state, payload, Date.now())
    this.runs.set(run.sessionId, { run: parsed, payload })
  }

  remove(sessionId: string, runId?: string): void {
    const saved = this.runs.get(sessionId)
    if (!saved || (runId && saved.run.runId !== runId)) return
    if (runId) getDb().prepare('DELETE FROM runs WHERE session_id = ? AND run_id = ?').run(sessionId, runId)
    else getDb().prepare('DELETE FROM runs WHERE session_id = ?').run(sessionId)
    this.runs.delete(sessionId)
  }

  claim(run: RestartRun): boolean {
    const claimed = restartRunSchema.parse({ ...run, state: 'delivering' })
    const payload = JSON.stringify(claimed)
    const result = getDb().prepare(`UPDATE runs SET state = 'delivering', payload = ?, updated_at = ?
      WHERE session_id = ? AND run_id = ? AND state != 'delivering'`)
      .run(payload, Date.now(), run.sessionId, run.runId)
    if (Number(result.changes) !== 1) {
      this.reload()
      return false
    }
    this.runs.set(run.sessionId, { run: claimed, payload })
    return true
  }

  private reload(): void {
    this.runs.clear()
    for (const row of getDb().prepare('SELECT payload FROM runs ORDER BY updated_at, session_id').all()) {
      const run = restartRunSchema.parse(JSON.parse(z.object({ payload: z.string() }).parse(row).payload))
      this.runs.set(run.sessionId, { run, payload: JSON.stringify(run) })
    }
  }
}

function writeExchange(record: SavedExchange): void {
  const { deliveryState, deliveryQueueId, reportText, reply, ...fields } = record
  getDb().prepare(`INSERT INTO run_exchanges(exchange_id, sender_session_id, target_session_id, run_id, state,
    delivery_state, delivery_queue_id, payload, report, reply, settled_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(exchange_id) DO UPDATE SET
    sender_session_id = excluded.sender_session_id, target_session_id = excluded.target_session_id,
    run_id = excluded.run_id, state = excluded.state, delivery_state = excluded.delivery_state,
    delivery_queue_id = excluded.delivery_queue_id, payload = excluded.payload, report = excluded.report,
    reply = excluded.reply, settled_at = excluded.settled_at, updated_at = excluded.updated_at`)
    .run(record.exchangeId, record.senderSessionId, record.targetSessionId, record.runId ?? null, record.state,
      deliveryState ?? null, deliveryQueueId ?? null, JSON.stringify(fields), reportText ?? null, reply ?? null,
      record.settledAt ?? null, Date.now())
}
