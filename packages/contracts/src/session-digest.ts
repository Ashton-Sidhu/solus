


import { z } from 'zod'
import type { ChangedFileStat } from './git-types'
import type { SessionArtifact } from './session-artifacts'
import type { SessionExecution } from './session-execution'
import type { SessionRecord } from './types'

export const DIGEST_TURNS = 500
export const DIGEST_SUBAGENTS = 200
export const DIGEST_TOOL_BUCKET_MS = 15_000
export const DIGEST_TEXT_LENGTH = 240
export const SESSION_CHANGE_SUMMARY_FILES = 500

export interface ChangeCounts {
  filesChanged: number
  additions: number
  deletions: number
}

export interface SessionChangeTotals extends ChangeCounts {
  files: ChangedFileStat[]
}

export interface ChangedRepository {
  repositoryPath: string
  name: string
}

export type SessionRepositoryChanges = ChangedRepository & SessionChangeTotals

export interface SessionChangeSummary extends SessionChangeTotals {
  repositories?: SessionRepositoryChanges[]
}

export interface DigestTurnChanges extends ChangeCounts {
  repositories?: (ChangedRepository & ChangeCounts)[]
}

export interface DigestTurn {
  id: string
  startedAt: number
  endedAt: number
  settled: boolean
  outcome?: 'completed' | 'failed' | 'interrupted' | 'dead'
  prompt: string
  toolCalls: [number, number][]
  changes: DigestTurnChanges | null
  costUsd?: number
}

export interface DigestSubagent {
  id: string
  providerTaskId?: string
  title: string
  status: 'running' | 'completed' | 'failed' | 'stopped'
  startedAt: number
  endedAt: number | null
  detail: string
  canStop?: true
  workflow?: DigestWorkflow
}

export interface DigestWorkflow {
  phases: { index: number; title: string }[]
  agents: {
    index: number
    label: string
    state: 'queued' | 'running' | 'completed' | 'failed'
    phaseIndex?: number
    phaseTitle?: string
    attempt?: number
  }[]
}

export interface SessionDigest {
  sessionId: string
  turns: DigestTurn[]
  changes: SessionChangeSummary | null
  subagents: DigestSubagent[]
  lastReply: string | null
  updatedAt: number
}

export interface SessionTreeNode {
  record: SessionRecord
  digest: SessionDigest | null
  artifacts: SessionArtifact[]
  subagentExecutions?: SessionSubagentExecution[]
}

export interface SessionSubagentExecution {
  toolId: string
  execution: SessionExecution
}

export interface SessionTree {
  nodes: SessionTreeNode[]
  relations?: SessionTreeRelation[]
}

export interface SessionTreeRelation {
  kind: 'parent' | 'fork-source' | 'fork'
  sessionId: string
  title: string
  runnerHostId: string | null
  hostLabel?: string
}

export interface SessionMergeBackPrompt {
  target: SessionTreeRelation
  prompt: string
}

export function digestLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > DIGEST_TEXT_LENGTH ? `${line.slice(0, DIGEST_TEXT_LENGTH - 1)}…` : line
}

const changeCountsSchema = z.object({ filesChanged: z.number(), additions: z.number(), deletions: z.number() })
const changeTotalsSchema = changeCountsSchema.extend({
  files: z.array(z.object({ path: z.string(), additions: z.number(), deletions: z.number(), status: z.enum(['A', 'M', 'D', 'R']) })),
})
const changedRepository = { repositoryPath: z.string(), name: z.string() }

export const sessionDigestSchema = z.object({
  sessionId: z.string(),
  turns: z.array(z.object({
    id: z.string(),
    startedAt: z.number(),
    endedAt: z.number(),
    settled: z.boolean(),
    outcome: z.enum(['completed', 'failed', 'interrupted', 'dead']).optional(),
    prompt: z.string(),
    toolCalls: z.array(z.tuple([z.number(), z.number()])),
    changes: changeCountsSchema.extend({
      repositories: z.array(changeCountsSchema.extend(changedRepository)).optional(),
    }).nullable(),
    costUsd: z.number().nonnegative().optional(),
  })),
  changes: changeTotalsSchema.extend({
    repositories: z.array(changeTotalsSchema.extend(changedRepository)).optional(),
  }).nullable(),
  subagents: z.array(z.object({
    id: z.string(),
    providerTaskId: z.string().optional(),
    title: z.string(),
    status: z.enum(['running', 'completed', 'failed', 'stopped']),
    startedAt: z.number(),
    endedAt: z.number().nullable(),
    detail: z.string(),
    canStop: z.literal(true).optional(),
    workflow: z.object({
      phases: z.array(z.object({ index: z.number(), title: z.string() })),
      agents: z.array(z.object({
        index: z.number(), label: z.string(), state: z.enum(['queued', 'running', 'completed', 'failed']),
        phaseIndex: z.number().optional(), phaseTitle: z.string().optional(), attempt: z.number().optional(),
      })),
    }).optional(),
  })),
  lastReply: z.string().nullable(),
  updatedAt: z.number(),
}) satisfies z.ZodType<SessionDigest>
