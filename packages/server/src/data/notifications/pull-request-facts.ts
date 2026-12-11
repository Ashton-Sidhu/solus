import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/database'

const PULL_REQUESTS_KEPT = 200

const pullRequestFactsSchema = z.object({
  number: z.number(),
  updatedAt: z.string(),
  headSha: z.string(),
  isAuthor: z.boolean(),
  isListed: z.boolean(),
  reviewers: z.array(z.string()),
  assigned: z.boolean(),
  checksFailed: z.boolean().nullable(),
  conflicting: z.boolean().nullable(),
  ready: z.boolean().nullable(),
  changesRequested: z.boolean(),
  remarksThrough: z.string(),
  remarkIdsAtWatermark: z.array(z.string()),
})
export type PullRequestFacts = z.infer<typeof pullRequestFactsSchema>

const repositoryFactsSchema = z.object({
  needsReviewRead: z.boolean(),
  pullRequests: z.array(pullRequestFactsSchema),
})
export type RepositoryFacts = z.infer<typeof repositoryFactsSchema>

export interface FactsOwner {
  viewer: string
  repository: string
  userKey: string
}

const rowSchema = z.object({
  facts: z.string().transform((value) => repositoryFactsSchema.parse(JSON.parse(value))),
  updated_at: z.coerce.number(),
})

export async function readRepositoryFacts(db: Db, { viewer, repository, userKey }: FactsOwner): Promise<{ facts: RepositoryFacts; savedAt: number }> {
  const row = rowSchema.nullish().parse(await db.get(sql`
    SELECT facts, updated_at FROM pull_request_facts WHERE viewer = ${viewer} AND repository = ${repository} AND user_id = ${userKey}
  `))
  return row ? { facts: row.facts, savedAt: row.updated_at } : { facts: { needsReviewRead: false, pullRequests: [] }, savedAt: 0 }
}

export async function saveRepositoryFacts(tx: Db, { viewer, repository, userKey }: FactsOwner, facts: RepositoryFacts, savedAt: number): Promise<void> {
  const kept = JSON.stringify({ ...facts, pullRequests: withinLimit(facts.pullRequests, viewer) })
  await tx.run(sql`
    INSERT INTO pull_request_facts (viewer, repository, user_id, facts, updated_at) VALUES (${viewer}, ${repository}, ${userKey}, ${kept}, ${savedAt})
    ON CONFLICT (viewer, repository, user_id) DO UPDATE SET facts = excluded.facts, updated_at = excluded.updated_at
  `)
}

function withinLimit(pullRequests: readonly PullRequestFacts[], viewer: string): PullRequestFacts[] {
  const surplus = pullRequests.length - PULL_REQUESTS_KEPT
  if (surplus <= 0) return [...pullRequests]
  const dropped = new Set(pullRequests.filter((facts) => !mayAsk(facts, viewer)).slice(0, surplus))
  return pullRequests.filter((facts) => !dropped.has(facts))
}

function mayAsk(facts: PullRequestFacts, viewer: string): boolean {
  return facts.assigned || facts.reviewers.includes(viewer) || !!facts.checksFailed || !!facts.conflicting || !!facts.ready || facts.changesRequested
}
