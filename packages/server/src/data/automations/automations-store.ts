import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb, withTx } from '../../db'
import { sqliteQuery } from '../../db/sql'
import { createLogger } from '../../logger'
import { nextRunFrom, scheduleHasEnded, validateTrigger } from './automation-schedule'
import { LOCAL_ORGANIZATION_ID, cloudOrganizationId } from '../../host/machine-kind'
import { getSessionRecord, organizationOfSession } from '../sessions/session-records'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { roleOf, visibleTo, type ResourceRow } from '../../admission/access'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import { hostKeyOf, hostUserKey } from '../../host/host-user'
import type {
  Automation,
  AutomationAction,
  AutomationRun,
  AutomationRunPoint,
  AutomationsChangedEvent,
  AutomationTrigger,
} from '@solus/contracts/types'
import { executionPreferenceSnapshotSchema, type ExecutionPreferences } from '@solus/contracts/settings'
import { subjectKey } from '@solus/contracts/notifications'
import { attributionSchema, userKey, type Attribution } from '@solus/contracts/user'
import { followHostUser, hostAttribution } from '../stored-attribution'
import { notify, resolve } from '../notifications/store'
import { getDatabase } from '../../db/database'
import { SESSION_AGENT_IDS, agentIdSchema } from '@solus/contracts/types'

const log = createLogger('automations', 'automations-store.ts')

const MAX_RUNS_PER_AUTOMATION = 50
const MAX_RUN_OUTPUT_CHARS = 20_000

const runStatusSchema = z.enum(['skipped', 'running', 'succeeded', 'failed', 'cancelled'])
const automationTriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual') }),
  z.object({ type: z.literal('once'), runAt: z.string() }),
  z.object({ type: z.literal('interval'), everyMinutes: z.number(), endsAt: z.string().optional() }),
  z.object({ type: z.literal('cron'), expr: z.string(), timezone: z.string().optional(), endsAt: z.string().optional() }),
])
const automationActionSchema = z.object({
  targetSessionId: z.string().trim().min(1).max(256).nullish(),
  delivery: z.enum(['queue', 'steer']).optional(),
  gateScript: z.string().max(32768).nullish(),
  gateTimeoutSeconds: z.number().int().min(1).max(600).optional(),
  prompt: z.string(),
  agentProvider: agentIdSchema,
  modelId: z.string().nullable(),
  reasoningEffort: reasoningEffortSchema,
  fastMode: z.boolean().optional(),
  cwd: z.string(),
  useWorktree: z.boolean().optional(),
  planRefs: z.array(z.object({
    planId: z.string(),
    title: z.string(),
    filePath: z.string().optional(),
    content: z.string().optional(),
  })).optional(),
  workRefs: z.array(z.object({
    workId: z.string(),
    title: z.string(),
    type: z.enum(['doc', 'slides', 'artifact']),
  })).optional(),
})
const automationMetadataSchema = z.object({
  archivedAt: z.string().optional(),
  archiveRequested: z.boolean().optional(),
  createdBy: attributionSchema.transform(followHostUser).optional(),
  executionPreferences: executionPreferenceSnapshotSchema.optional(),
  lastRunId: z.string().optional(),
  lastRunStatus: runStatusSchema.optional(),
  lastRunQueued: z.boolean().optional(),
  lastRunAt: z.string().optional(),
})
const automationRunDataSchema = z.object({
  queued: z.boolean().optional(),
  targetSessionId: z.string().optional(),
  targetProvider: agentIdSchema.optional(),
  targetCwd: z.string().optional(),
  sessionId: z.string().nullable().optional(),
  branch: z.string().optional(),
  worktreePath: z.string().optional(),
  error: z.string().optional(),
})
const automationRowSchema = z.object({
  id: z.string(),
  organization_id: z.string().catch('local'),
  created_by: z.string(),
  name: z.string(),
  enabled: z.number(),
  favorite: z.number().nullable(),
  action: z.string(),
  trigger_config: z.string(),
  next_run_at: z.number().nullable(),
  last_run: z.string().nullable(),
  summary: z.string().nullish(),
  created_at: z.number(),
  updated_at: z.number(),
})
const automationRunRowSchema = z.object({
  id: z.string(),
  automation_id: z.string(),
  started_at: z.number(),
  finished_at: z.number().nullable(),
  status: runStatusSchema,
  output: z.string().nullable(),
  data: z.string().nullable(),
})

type AutomationRow = z.infer<typeof automationRowSchema>
type AutomationRunRow = z.infer<typeof automationRunRowSchema>

function parseJson<T>(source: string, schema: z.ZodType<T>): T {
  return schema.parse(JSON.parse(source))
}


type AutomationsChangedListener = (event: AutomationsChangedEvent) => void
const changedListeners = new Set<AutomationsChangedListener>()
export function onAutomationsChanged(listener: AutomationsChangedListener): () => void {
  changedListeners.add(listener)
  return () => changedListeners.delete(listener)
}
function emitChanged(event: AutomationsChangedEvent): void {
  for (const listener of changedListeners) {
    try {
      listener(event)
    } catch (err: any) {
      log.error('automations_changed_listener_failed', { error: err instanceof Error ? err.message : String(err) })
    }
  }
}

function epochMs(value: string): number {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) throw new Error(`Invalid automation timestamp: ${value}`)
  return timestamp
}

function isoTime(value: number): string {
  return new Date(value).toISOString()
}

function automationFromRow(row: AutomationRow): Automation {
  const metadata = row.last_run
    ? parseJson(row.last_run, automationMetadataSchema)
    : automationMetadataSchema.parse({})
  const automation: Automation = {
    ...metadata,
    createdBy: metadata.createdBy ?? hostAttribution(),
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    enabled: row.enabled === 1,
    action: parseJson(row.action, automationActionSchema),
    trigger: parseJson(row.trigger_config, automationTriggerSchema),
    createdAt: isoTime(row.created_at),
    updatedAt: isoTime(row.updated_at),
  }
  setRunPreview(automation, row.summary)
  if (row.favorite !== null) automation.favorite = row.favorite === 1
  if (row.next_run_at !== null) automation.nextRunAt = isoTime(row.next_run_at)
  return automation
}

function runFromRow(row: AutomationRunRow): AutomationRun {
  const data = row.data ? parseJson(row.data, automationRunDataSchema) : {}
  const run: AutomationRun = {
    ...data,
    id: row.id,
    automationId: row.automation_id,
    startedAt: isoTime(row.started_at),
    status: row.status,
  }
  if (row.finished_at !== null) run.finishedAt = isoTime(row.finished_at)
  if (row.output !== null) run.output = row.output
  return run
}

function writeAutomation(db: DatabaseSync, automation: Automation, ownerKey = ''): void {
  const {
    id,
    organizationId,
    name,
    enabled,
    favorite,
    action,
    trigger,
    nextRunAt,
    createdAt,
    updatedAt,
    lastRunError: _lastRunError,
    lastRunSummary: _lastRunSummary,
    role: _role,
    ...lastRun
  } = automation
  db.prepare(`
    INSERT INTO automations(
      id, organization_id, created_by, name, enabled, favorite, action, trigger_config, next_run_at,
      last_run, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      enabled = excluded.enabled,
      favorite = excluded.favorite,
      action = excluded.action,
      trigger_config = excluded.trigger_config,
      next_run_at = excluded.next_run_at,
      last_run = excluded.last_run,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `).run(
    id,
    organizationId ?? cloudOrganizationId() ?? LOCAL_ORGANIZATION_ID,
    ownerKey,
    name,
    enabled ? 1 : 0,
    favorite === undefined ? null : favorite ? 1 : 0,
    JSON.stringify(action),
    JSON.stringify(trigger),
    nextRunAt === undefined ? null : epochMs(nextRunAt),
    JSON.stringify(lastRun),
    epochMs(createdAt),
    epochMs(updatedAt),
  )
}

function writeRun(db: DatabaseSync, run: AutomationRun): void {
  const {
    id,
    automationId,
    startedAt,
    finishedAt,
    status,
    output,
    ...data
  } = run
  db.prepare(`
    INSERT INTO automation_runs(
      id, automation_id, started_at, finished_at, status, output, data
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      automation_id = excluded.automation_id,
      started_at = excluded.started_at,
      finished_at = excluded.finished_at,
      status = excluded.status,
      output = excluded.output,
      data = excluded.data
  `).run(
    id,
    automationId,
    epochMs(startedAt),
    finishedAt === undefined ? null : epochMs(finishedAt),
    status,
    output ?? null,
    JSON.stringify(data),
  )
}

function pruneRuns(db: DatabaseSync, automationId: string): void {
  db.prepare(`
    DELETE FROM automation_runs
    WHERE automation_id = ?
      AND id NOT IN (
        SELECT id
        FROM automation_runs
        WHERE automation_id = ?
        ORDER BY started_at DESC, rowid DESC
        LIMIT ?
      )
  `).run(automationId, automationId, MAX_RUNS_PER_AUTOMATION)
}

const database = getDb

export function automationTarget(sessionId: string, ownerKey: string, organizationId: string) {
  const target = z.object({ provider: agentIdSchema, cwd: z.string().min(1).nullable() }).nullish().parse(database().prepare(`
    SELECT provider, cwd FROM session_records
    WHERE session_id = ? AND created_by = ? AND organization_id = ?
      AND started_at IS NOT NULL AND runner_host_id IS NULL
  `).get(sessionId, ownerKey, organizationId))
  if (!target?.cwd) throw new Error('Choose a session you own on this host in the same organization.')
  return { provider: target.provider, cwd: target.cwd }
}

function assertValidAction(action: AutomationAction): void {
  automationActionSchema.parse(action)
  if (action.targetSessionId && action.useWorktree) throw new Error('A target session uses its own checkout.')
  if (!action.targetSessionId && action.delivery === 'steer') throw new Error('Steer or start requires a target session.')
  if (!SESSION_AGENT_IDS.some((agent) => agent === action.agentProvider)) {
    throw new Error(`Unsupported automation agent provider: ${action.agentProvider}`)
  }
  if (!action.prompt.trim()) throw new Error('Automation prompt cannot be empty.')
  if (!action.cwd.trim()) throw new Error('Automation cwd cannot be empty.')
}

function assertValidTrigger(trigger: AutomationTrigger): void {
  const err = validateTrigger(trigger)
  if (err) throw new Error(err)
}

export async function createAutomation(
  name: string,
  action: AutomationAction,
  createdBy: Attribution,
  enabled = true,
  trigger: AutomationTrigger = { type: 'manual' },
  executionPreferences?: ExecutionPreferences,
  organizationId?: string,
): Promise<Automation> {
  assertValidAction(action)
  assertValidTrigger(trigger)
  const now = new Date()
  const nowIso = now.toISOString()
  const sessionId = createdBy.kind === 'agent' ? createdBy.sessionId : ''
  const automation: Automation = {
    id: randomUUID(),
    organizationId: organizationId ?? (sessionId ? await organizationOfSession(sessionId) : cloudOrganizationId() ?? LOCAL_ORGANIZATION_ID),
    name,
    enabled,
    action,
    trigger,
    nextRunAt: enabled ? nextRunFrom(trigger, now) : undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy,
  }
  if (executionPreferences) automation.executionPreferences = { capturedAt: now.getTime(), preferences: executionPreferences }
  const ownerKey = await creatorKeyOf(createdBy) ?? hostUserKey()
  if (action.targetSessionId) {
    automationTarget(action.targetSessionId, ownerKey, automation.organizationId!)
    automation.action = { ...action, delivery: action.delivery ?? 'queue' }
  }
  writeAutomation(database(), automation, ownerKey)
  emitChanged({ kind: 'saved', automation })
  return automation
}

function visibleAutomations(actor: Actor) {
  return sqliteQuery(visibleTo(actor, 'automation', { id: sql`id`, organization: sql`organization_id`, owner: sql`created_by` }))
}

const automationWithSummary = `
  SELECT *, CASE WHEN json_extract(last_run, '$.lastRunStatus') IN ('failed', 'succeeded') THEN (
    SELECT substr(CASE WHEN status = 'failed' THEN json_extract(data, '$.error') ELSE output END, 1, 200)
    FROM automation_runs
    WHERE automation_id = automations.id AND id = json_extract(automations.last_run, '$.lastRunId')
  ) END AS summary
  FROM automations`

export async function listAutomations(actor: Actor): Promise<Automation[]> {
  const visible = visibleAutomations(actor)
  const rows = automationRowSchema.array().parse(database().prepare(`
    ${automationWithSummary}
    WHERE ${visible.text}
    ORDER BY created_at DESC
  `).all(...visible.params))
  return rows.map((row) => ({ ...automationFromRow(row), role: roleOf(actor, automationResource(row.id, { ownerKey: row.created_by, organizationId: row.organization_id })) }))
}

function automationResource(id: string, home: { ownerKey: string; organizationId: string }): ResourceRow {
  return { kind: 'automation', id, ...home, acl: [] }
}

export function withAutomationRole(actor: Actor, automation: Automation): Automation
export function withAutomationRole(actor: Actor, automation: Automation | null): Automation | null
export function withAutomationRole(actor: Actor, automation: Automation | null): Automation | null {
  const home = automation && automationHomeOf(automation.id)
  return automation && home ? { ...automation, role: roleOf(actor, automationResource(automation.id, home)) } : automation
}

export function automationHomeOf(id: string): { ownerKey: string; organizationId: string } | null {
  const row = automationRowSchema.pick({ created_by: true, organization_id: true }).nullish().parse(
    database().prepare('SELECT created_by, organization_id FROM automations WHERE id = ?').get(id),
  )
  return row ? { ownerKey: row.created_by, organizationId: row.organization_id } : null
}

export async function readAutomation(actor: Actor, id: string): Promise<Automation | null> {
  const visible = visibleAutomations(actor)
  const row = automationRowSchema.nullish().parse(database().prepare(`${automationWithSummary} WHERE id = ? AND ${visible.text}`).get(id, ...visible.params))
  return row ? { ...automationFromRow(row), role: roleOf(actor, automationResource(row.id, { ownerKey: row.created_by, organizationId: row.organization_id })) } : null
}

export async function loadAutomation(id: string): Promise<Automation | null> {
  const row = automationRowSchema.nullish().parse(
    database().prepare(`${automationWithSummary} WHERE id = ?`).get(id),
  )
  return row ? automationFromRow(row) : null
}

type AutomationPatch = { archived?: boolean; name?: string; enabled?: boolean; favorite?: boolean; action?: Partial<AutomationAction>; trigger?: AutomationTrigger; executionPreferences?: ExecutionPreferences }

function checkGateOwner(actor: Actor | null, row: AutomationRow, patch: AutomationPatch, saved: AutomationAction, next: AutomationAction): void {
  if (!next.gateScript?.trim() && !saved.gateScript?.trim()) return
  if (!patch.action && !patch.trigger && patch.enabled !== true && patch.archived !== false) return
  const home = { organizationId: row.organization_id, ownerKey: row.created_by }
  if (!actor || roleOf(actor, automationResource(row.id, home)) !== 'owner') throw new Error('Only the automation owner can change or enable a pre-run script.')
}

function validateTargetChange(actor: Actor | null, row: AutomationRow, patch: AutomationPatch, saved: AutomationAction, next: AutomationAction): void {
  if (!saved.targetSessionId && !next.targetSessionId) return
  if (!patch.action && !patch.trigger && patch.enabled !== true && patch.archived !== false) return
  if (!actor || (actor.principal.kind !== 'system' && ownerKeyOf(actor) !== row.created_by)) {
    throw new Error('Only the automation owner can change or enable a target session.')
  }
  if (next.targetSessionId) {
    automationTarget(next.targetSessionId, row.created_by, row.organization_id)
    next.delivery ??= 'queue'
  } else if (patch.action?.targetSessionId === null && !patch.action.delivery) delete next.delivery
}

export async function updateAutomation(
  id: string,
  patch: AutomationPatch,
  actor: Actor | null,
): Promise<Automation | null> {
  const db = database()
  const row = automationRowSchema.nullish().parse(
    db.prepare(`${automationWithSummary} WHERE id = ?`).get(id),
  )
  if (!row) return null
  const existing = automationFromRow(row)
  const nextAction = patch.action ? { ...existing.action, ...patch.action } : existing.action
  checkGateOwner(actor, row, patch, existing.action, nextAction)
  validateTargetChange(actor, row, patch, existing.action, nextAction)
  const nextTrigger = patch.trigger ?? existing.trigger
  assertValidAction(nextAction)
  assertValidTrigger(nextTrigger)
  const enabledChanged = patch.enabled !== undefined && patch.enabled !== existing.enabled
  if (patch.name !== undefined) existing.name = patch.name
  if (patch.enabled !== undefined) existing.enabled = patch.enabled
  if (patch.favorite !== undefined) existing.favorite = patch.favorite
  if (patch.action) existing.action = nextAction
  if (patch.trigger !== undefined) existing.trigger = nextTrigger
  if (patch.executionPreferences) existing.executionPreferences = { capturedAt: Date.now(), preferences: patch.executionPreferences }

  if (patch.trigger !== undefined || enabledChanged) {
    existing.nextRunAt = existing.enabled ? nextRunFrom(existing.trigger, new Date()) : undefined
  }
  if (patch.archived === true) {
    existing.enabled = false
    existing.nextRunAt = undefined
    if (existing.lastRunStatus === 'running') existing.archiveRequested = true
    else existing.archivedAt = new Date().toISOString()
  } else if (patch.archived === false || patch.enabled === true) {
    delete existing.archivedAt
    delete existing.archiveRequested
  }
  existing.updatedAt = new Date().toISOString()
  writeAutomation(db, existing)
  emitChanged({ kind: 'saved', automation: existing })
  return existing
}

export async function pauseAutomationsOf(userId: string, organizationId: string): Promise<Automation[]> {
  const paused: Automation[] = []
  const personKey = hostKeyOf(userId)
  for (const automation of everyAutomation()) {
    if (!automation.enabled || automation.organizationId !== organizationId || await creatorKeyOf(automation.createdBy) !== personKey) continue
    const updated = await updateAutomation(automation.id, { enabled: false }, null)
    if (updated) paused.push(updated)
  }
  return paused
}

function everyAutomation(): Automation[] {
  return automationRowSchema.array().parse(database().prepare('SELECT * FROM automations').all()).map(automationFromRow)
}

export function automationsOfSession(sessionId: string): Automation[] {
  return everyAutomation().filter(({ createdBy }) => createdBy.kind === 'agent' && createdBy.sessionId === sessionId)
}

export async function creatorKeyOf(createdBy: Attribution): Promise<string | null> {
  if (createdBy.kind === 'user') return userKey(createdBy.user.id)
  if ((createdBy.kind === 'agent' || createdBy.kind === 'automation') && createdBy.for) return userKey(createdBy.for.id)
  if (createdBy.kind === 'agent' && createdBy.sessionId) return (await getSessionRecord(ANY_ORGANIZATION, createdBy.sessionId))?.ownerKey ?? null
  return null
}

export async function deleteAutomation(id: string): Promise<boolean> {
  const automation = await loadAutomation(id)
  if (!automation) return false
  const deleted = await getDatabase().transaction(async (tx) => {
    if (database().prepare('DELETE FROM automations WHERE id = ?').run(id).changes === 0) return false
    await resolve(tx, automation.organizationId ?? LOCAL_ORGANIZATION_ID, subjectKey({ kind: 'automation', automationId: id }))
    return true
  })
  if (deleted) emitChanged({ kind: 'deleted', automationId: id })
  return deleted
}


export async function claimDueAutomations(
  now = new Date(),
  isRunning?: (automationId: string) => boolean,
): Promise<Automation[]> {
  const db = database()
  const nowMs = now.getTime()
  const nowIso = now.toISOString()
  const { due, advanced } = withTx(() => {
    const rows = automationRowSchema.array().parse(db.prepare(`
      SELECT *
      FROM automations
      WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
    `).all(nowMs))
    const advanced = rows
      .map(automationFromRow)
      .filter((automation) => automation.trigger.type !== 'manual' && !isRunning?.(automation.id))

    const due = advanced.filter((automation) => !scheduleHasEnded(automation.trigger, now))

    for (const automation of advanced) {
      if (automation.trigger.type === 'once') {
        automation.nextRunAt = undefined
        automation.enabled = false
      } else {
        automation.nextRunAt = nextRunFrom(automation.trigger, now)
      }
      automation.updatedAt = nowIso
      writeAutomation(db, automation)
    }
    return { due, advanced }
  })
  for (const automation of advanced) emitChanged({ kind: 'saved', automation })
  return due
}

const nextDueRowSchema = z.object({ id: z.string(), next_run_at: z.number() })

export function nextAutomationDueAt(isRunning?: (automationId: string) => boolean): number | null {
  const rows = nextDueRowSchema.array().parse(database().prepare(`
    SELECT id, next_run_at FROM automations
    WHERE enabled = 1 AND next_run_at IS NOT NULL AND json_extract(trigger_config, '$.type') <> 'manual'
    ORDER BY next_run_at
  `).all())
  return rows.find((row) => !isRunning?.(row.id))?.next_run_at ?? null
}


export async function listRuns(actor: Actor, id: string): Promise<AutomationRun[]> {
  const visible = visibleAutomations(actor)
  const rows = automationRunRowSchema.array().parse(database().prepare(`
    SELECT *
    FROM automation_runs
    WHERE automation_id = ? AND automation_id IN (SELECT id FROM automations WHERE ${visible.text})
    ORDER BY started_at DESC, rowid DESC
  `).all(id, ...visible.params))
  return rows.map(runFromRow)
}

const runPointRowSchema = automationRunRowSchema.pick({ id: true, automation_id: true, started_at: true, finished_at: true, status: true })

export async function listRecentRuns(perAutomation: number, actor: Actor): Promise<AutomationRunPoint[]> {
  const visible = visibleAutomations(actor)
  const rows = runPointRowSchema.extend({ queued: z.number().nullish() }).array().parse(database().prepare(`
    SELECT id, automation_id, started_at, finished_at, status, json_extract(data, '$.queued') AS queued
    FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY automation_id ORDER BY started_at DESC, rowid DESC) AS recency
      FROM automation_runs
      WHERE automation_id IN (SELECT id FROM automations WHERE ${visible.text})
    )
    WHERE recency <= ?
    ORDER BY automation_id, recency
  `).all(...visible.params, Math.max(0, Math.floor(perAutomation))))
  return rows.map((row) => ({
    id: row.id,
    automationId: row.automation_id,
    startedAt: isoTime(row.started_at),
    status: row.status,
    ...(row.queued && { queued: true }),
    finishedAt: row.finished_at === null ? undefined : isoTime(row.finished_at),
  }))
}

export function unfinishedTargetRuns(): AutomationRun[] {
  return automationRunRowSchema.array().parse(database().prepare(`
    SELECT * FROM automation_runs WHERE status = 'running' AND json_extract(data, '$.targetSessionId') IS NOT NULL
  `).all()).map(runFromRow)
}

export async function startRun(automationId: string, targetSessionId?: string | null): Promise<AutomationRun> {
  const run: AutomationRun = {
    id: randomUUID(),
    automationId,
    startedAt: new Date().toISOString(),
    status: 'running',
    ...(targetSessionId && { targetSessionId }),
  }
  const db = database()
  const automation = withTx(() => {
    writeRun(db, run)
    pruneRuns(db, automationId)

    const row = automationRowSchema.nullish().parse(
      db.prepare('SELECT * FROM automations WHERE id = ?').get(automationId),
    )
    if (!row) return null
    const stored = automationFromRow(row)
    stored.lastRunId = run.id
    stored.lastRunStatus = 'running'
    delete stored.lastRunQueued
    stored.lastRunAt = run.startedAt
    writeAutomation(db, stored)
    return stored
  })
  if (automation) emitChanged({ kind: 'run-started', automation, run })
  return run
}

export function attachRunSession(
  automationId: string,
  runId: string,
  sessionId: string,
  branch?: string,
  worktreePath?: string,
  target?: { queued: boolean; provider: AutomationAction['agentProvider']; cwd: string },
): void {
  const db = database()
  const result = withTx(() => {
    const runRow = automationRunRowSchema.nullish().parse(db.prepare(`
      SELECT *
      FROM automation_runs
      WHERE automation_id = ? AND id = ?
    `).get(automationId, runId))
    const run = runRow ? runFromRow(runRow) : null
    if (!run || run.status !== 'running') return { automation: null, run: null }
    run.sessionId = sessionId
    if (target) {
      run.queued = target.queued
      run.targetProvider = target.provider
      run.targetCwd = target.cwd
    }
    if (branch) run.branch = branch
    if (worktreePath) run.worktreePath = worktreePath
    writeRun(db, run)

    const automationRow = automationRowSchema.nullish().parse(
      db.prepare('SELECT * FROM automations WHERE id = ?').get(automationId),
    )
    const automation = automationRow ? automationFromRow(automationRow) : null
    if (target && automation?.lastRunId === runId) {
      automation.lastRunQueued = target.queued
      writeAutomation(db, automation)
    }
    return { automation, run }
  })
  if (result.automation && result.run) {
    emitChanged({ kind: 'run-updated', automation: result.automation, run: result.run })
  }
}

function setRunPreview(automation: Automation, text?: string | null) {
  if (!text) return
  const preview = firstLine(text.slice(0, 200))
  if (automation.lastRunStatus === 'failed') automation.lastRunError = preview
  else if (automation.lastRunStatus === 'succeeded') automation.lastRunSummary = preview
}

function firstLine(text: string | undefined): string | undefined {
  return text?.split('\n').find((line) => line.trim())
}

export async function finishRun(
  automationId: string,
  runId: string,
  outcome: Pick<AutomationRun, 'status' | 'output' | 'sessionId' | 'error' | 'branch' | 'worktreePath'>,
): Promise<void> {
  if (outcome.output && outcome.output.length > MAX_RUN_OUTPUT_CHARS) {
    outcome = { ...outcome, output: `${outcome.output.slice(0, MAX_RUN_OUTPUT_CHARS)}\n… [output truncated]` }
  }

  const db = database()
  const responsible = await loadAutomation(automationId)
  const recipient = responsible ? await creatorKeyOf(responsible.createdBy) : null
  const result = await getDatabase().transaction(async (tx) => {
    const runRow = automationRunRowSchema.nullish().parse(db.prepare(`
      SELECT *
      FROM automation_runs
      WHERE automation_id = ? AND id = ?
    `).get(automationId, runId))
    const finished = runRow ? runFromRow(runRow) : null
    if (finished) {
      delete finished.queued
      Object.assign(finished, outcome, { finishedAt: new Date().toISOString() })
      writeRun(db, finished)
    }

    const automationRow = automationRowSchema.nullish().parse(
      db.prepare('SELECT * FROM automations WHERE id = ?').get(automationId),
    )
    const automation = automationRow ? automationFromRow(automationRow) : null
    if (automation?.lastRunId === runId) {
      delete automation.lastRunQueued
      automation.lastRunStatus = outcome.status
      setRunPreview(automation, outcome.status === 'failed' ? outcome.error : outcome.output)
      if (automation.archiveRequested) {
        if (outcome.status !== 'failed') {
          automation.archivedAt = new Date().toISOString()
          automation.enabled = false
          automation.nextRunAt = undefined
        }
        delete automation.archiveRequested
      }
      writeAutomation(db, automation)
    }
    if (finished && responsible && outcome.status !== 'running' && outcome.status !== 'skipped') {
      const organizationId = responsible.organizationId ?? LOCAL_ORGANIZATION_ID
      const subject = { kind: 'automation' as const, automationId, runId, sessionId: finished.sessionId || undefined }
      if (outcome.status === 'succeeded') await resolve(tx, organizationId, subjectKey(subject))
      if (recipient) await notify(tx, {
        organizationId, eventId: `automation.finished:${runId}`, recipients: [recipient],
        facts: { kind: 'automation.finished', status: outcome.status }, subject,
        by: { kind: 'automation', automationId, name: responsible.name },
        title: responsible.name, text: firstLine(outcome.error ?? outcome.output),
      })
    }
    return { automation, finished }
  })
  if (result.automation && result.finished) {
    emitChanged({ kind: 'run-finished', automation: result.automation, run: result.finished })
  }
}

export async function loadRun(actor: Actor, automationId: string, runId: string): Promise<AutomationRun | null> {
  const visible = visibleAutomations(actor)
  const row = automationRunRowSchema.nullish().parse(database().prepare(`
    SELECT *
    FROM automation_runs
    WHERE automation_id = ? AND id = ? AND automation_id IN (SELECT id FROM automations WHERE ${visible.text})
  `).get(automationId, runId, ...visible.params))
  return row ? runFromRow(row) : null
}

export async function deleteExpiredArchivedAutomations(retentionDays: number, now = new Date(), isRunning?: (id: string) => boolean): Promise<number> {
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
    throw new Error('Archive retention must be between 1 and 3650 days.')
  }
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000).toISOString()
  const db = database()
  const deleted = await getDatabase().transaction(async (tx) => {
    const rows = automationRowSchema.array().parse(db.prepare(`
      SELECT * FROM automations WHERE enabled = 0
      AND json_extract(last_run, '$.archivedAt') <= ?
    `).all(cutoff))
    const ids: string[] = []
    for (const row of rows) {
      const automation = automationFromRow(row)
      if (automation.lastRunStatus === 'running' || isRunning?.(automation.id)) continue
      db.prepare('DELETE FROM automations WHERE id = ?').run(automation.id)
      await resolve(tx, automation.organizationId ?? LOCAL_ORGANIZATION_ID, subjectKey({ kind: 'automation', automationId: automation.id }))
      ids.push(automation.id)
    }
    return ids
  })
  for (const automationId of deleted) emitChanged({ kind: 'deleted', automationId })
  return deleted.length
}
