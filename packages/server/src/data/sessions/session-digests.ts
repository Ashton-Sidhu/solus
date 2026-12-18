import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { SessionArtifact } from '@solus/contracts/session-artifacts'
import { sessionDigestSchema, type SessionDigest, type SessionSubagentExecution, type SessionTree } from '@solus/contracts/session-digest'
import type { SessionRecordUpsert } from '@solus/contracts/types'
import { attributionSchema } from '@solus/contracts/user'
import { getDatabase } from '../../db/database'
import type { Actor } from '../../admission/actor'
import { recordScopeOf, type RecordScope } from '../../admission/principal'
import { scopeClause } from '../scope'
import { workTypeSchema } from '../works/work-rows'
import { sessionArtifactCopies, sessionDigests } from './schema'
import { ancestorsOf, getSessionRecord, organizationOfSession, upsertSessionRecord } from './session-records'
import { sessionExecutionSchema } from '@solus/contracts/session-execution'
import { readSessionExecutions, writeSessionExecution } from './session-executions'
import { readArtifactsBySession } from './session-artifacts'
import { sessionViewFor } from './session-states'
import { readVisibleSessionTree } from './visible-session-tree'


const artifactSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pull-request'),
    link: z.object({
      sessionId: z.string(),
      repository: z.string(),
      number: z.number(),
      url: z.string(),
      title: z.string(),
      source: z.enum(['branch', 'created', 'agent', 'manual']),
      createdBy: attributionSchema.optional(),
      linkedAt: z.number(),
      snapshot: z.object({
        number: z.number(),
        url: z.string(),
        title: z.string(),
        state: z.enum(['open', 'closed', 'merged']),
        draft: z.boolean(),
        updatedAt: z.string(),
        baseRepo: z.object({ host: z.string(), owner: z.string(), repo: z.string() }),
      }).optional(),
      missing: z.boolean().optional(),
      watch: z.object({ startedAt: z.number() }).optional(),
    }),
  }),
  z.object({ kind: z.literal('work'), workId: z.string(), title: z.string(), workType: workTypeSchema, linkedAt: z.number(), pinned: z.boolean().optional(), updatedAt: z.number().optional(), preview: z.string().optional() }),
  z.object({ kind: z.enum(['file', 'image']), hostId: z.string(), path: z.string(), title: z.string(), linkedAt: z.number() }),
  z.object({ kind: z.literal('automation'), hostId: z.string(), automationId: z.string(), title: z.string(), linkedAt: z.number() }),
  z.object({ kind: z.literal('app'), hostId: z.string(), appId: z.string(), slug: z.string(), title: z.string(), linkedAt: z.number() }),
]) satisfies z.ZodType<SessionArtifact>

const jsonRowSchema = z.object({ session_id: z.string(), value: z.string() })

type ChangeListener = (sessionId: string) => void
const listeners = new Set<ChangeListener>()

export function onSessionDigestChanged(listener: ChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export async function emitSessionDigestChanged(sessionId: string): Promise<void> {
  for (const reader of await ancestorsOf(sessionId)) {
    for (const listener of listeners) listener(reader)
  }
}

export async function writeSessionDigest(digest: SessionDigest): Promise<void> {
  const organizationId = await organizationOfSession(digest.sessionId)
  await getDatabase().run(sql`
    INSERT INTO ${sessionDigests}(session_id, organization_id, digest, updated_at)
    VALUES (${digest.sessionId}, ${organizationId}, ${JSON.stringify(digest)}, ${digest.updatedAt})
    ON CONFLICT(session_id) DO UPDATE SET digest = excluded.digest, updated_at = excluded.updated_at
  `)
}

export async function readSessionDigests(scope: RecordScope, sessionIds: readonly string[]): Promise<Map<string, SessionDigest>> {
  if (sessionIds.length === 0) return new Map()
  const rows = jsonRowSchema.array().parse(await getDatabase().all(sql`
    SELECT session_id, digest AS value FROM ${sessionDigests}
    WHERE ${scopeClause(scope, sql`${sessionDigests}.organization_id`)} AND session_id IN (${inList(sessionIds)})
  `))
  return new Map(rows.map((row) => [row.session_id, sessionDigestSchema.parse(JSON.parse(row.value))]))
}

export async function readSessionTree(actor: Actor, sessionId: string): Promise<SessionTree> {
  const scope = recordScopeOf(actor.principal)
  const records = await readVisibleSessionTree(actor, sessionId)
  if (records.length === 0) return { nodes: [] }
  const ids = records.map((record) => record.sessionId)
  const localIds = records.filter((record) => !record.runnerHostId).map((record) => record.sessionId)
  const remoteIds = records.filter((record) => record.runnerHostId).map((record) => record.sessionId)
  const [digests, artifacts, copies, executions] = await Promise.all([
    readSessionDigests(scope, ids),
    localIds.length ? readArtifactsBySession(scope, localIds) : new Map<string, SessionArtifact[]>(),
    readArtifactCopies(scope, remoteIds),
    readSessionExecutions(scope, ids, true),
  ])
  return {
    nodes: records.map((record) => {
      const digest = digests.get(record.sessionId) ?? null
      const saved = executions.get(record.sessionId)
      const toolIds = new Set(digest?.subagents.map((agent) => agent.id))
      return {
        record: { ...record, execution: saved?.execution, view: sessionViewFor(record.view, saved?.execution) },
        subagentExecutions: saved?.subagents.filter(({ toolId }) => toolIds.has(toolId)),
        digest,
        artifacts: artifacts.get(record.sessionId) ?? copies.get(record.sessionId) ?? [],
      }
    }),
  }
}

export interface RemoteSessionNode {
  record: SessionRecordUpsert
  digest: SessionDigest | null
  subagentExecutions?: SessionSubagentExecution[]
  artifacts: SessionArtifact[]
}

export async function storeRemoteSessionTree(parentSessionId: string, nodes: readonly RemoteSessionNode[]): Promise<void> {
  const parent = await getSessionRecord(await organizationOfSession(parentSessionId), parentSessionId)
  if (!parent || nodes.length === 0) return
  const birth = { organizationId: parent.organizationId, ownerKey: parent.ownerKey }
  for (const node of nodes) {
    await upsertSessionRecord(parent.organizationId, { ...node.record, rootSessionId: parent.rootSessionId ?? parent.sessionId }, birth)
    for (const agent of node.subagentExecutions ?? []) {
      await writeSessionExecution(parent.organizationId, node.record.sessionId, agent.toolId, sessionExecutionSchema.parse(agent.execution))
    }
    if (node.digest) await writeSessionDigest(sessionDigestSchema.parse(node.digest))
    await writeArtifactCopy(node.record.sessionId, parent.organizationId, artifactSchema.array().parse(node.artifacts))
  }
  await emitSessionDigestChanged(parentSessionId)
}

async function writeArtifactCopy(sessionId: string, organizationId: string, artifacts: SessionArtifact[]): Promise<void> {
  await getDatabase().run(sql`
    INSERT INTO ${sessionArtifactCopies}(session_id, organization_id, artifacts, updated_at)
    VALUES (${sessionId}, ${organizationId}, ${JSON.stringify(artifacts)}, ${Date.now()})
    ON CONFLICT(session_id) DO UPDATE SET artifacts = excluded.artifacts, updated_at = excluded.updated_at
  `)
}

async function readArtifactCopies(scope: RecordScope, sessionIds: readonly string[]): Promise<Map<string, SessionArtifact[]>> {
  if (sessionIds.length === 0) return new Map()
  const rows = jsonRowSchema.array().parse(await getDatabase().all(sql`
    SELECT session_id, artifacts AS value FROM ${sessionArtifactCopies}
    WHERE ${scopeClause(scope, sql`${sessionArtifactCopies}.organization_id`)} AND session_id IN (${inList(sessionIds)})
  `))
  return new Map(rows.map((row) => [row.session_id, artifactSchema.array().parse(JSON.parse(row.value))]))
}

function inList(ids: readonly string[]): ReturnType<typeof sql.join> {
  return sql.join(ids.map((id) => sql`${id}`), sql`, `)
}
