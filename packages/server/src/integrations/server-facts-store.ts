import { isSpecType, type PriorDiscovery } from '@modelcontextprotocol/client'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { IntegrationFacts } from '@solus/contracts/integration-types'
import { createLogger } from '../logger'
import type { UpstreamPrompt, UpstreamTool } from './gateway'
import { firstRow, runSql } from '../db/sql'
import type { UpstreamAddress } from './upstream-session'

const log = createLogger('integrations', 'server-facts-store.ts')

const FACTS_MAX_BYTES = 1024 * 1024

export interface SavedServerFacts {
  tools: UpstreamTool[]
  era: IntegrationFacts['era']
  instructions: string | null
  capabilities: IntegrationFacts['capabilities']
  prompts?: UpstreamPrompt[]
}

export interface SavedServerRow {
  verdict: { prior: PriorDiscovery; checkedAt: number } | null
  facts: SavedServerFacts | null
}

export type ServerFactsKey = UpstreamAddress & { personKey: string }

const rowSchema = z.object({ verdict: z.string().nullable(), verdict_at: z.number().nullable(), facts: z.string().nullable() })

const factsSchema = z.object({
  tools: z.array(z.unknown()),
  era: z.enum(['modern', 'legacy']).nullable(),
  instructions: z.string().nullable(),
  capabilities: z.object({ prompts: z.boolean(), resources: z.boolean(), resourceSubscribe: z.boolean(), tasks: z.boolean() }),
  prompts: z.array(z.unknown()).optional(),
})

function priorOf(text: string): PriorDiscovery | null {
  const value: unknown = JSON.parse(text)
  const parsed = z.object({ kind: z.literal('legacy') }).strict().or(z.object({ kind: z.literal('modern'), discover: z.unknown() }).strict()).safeParse(value)
  if (!parsed.success) return null
  if (parsed.data.kind === 'legacy') return { kind: 'legacy' }
  return isSpecType.DiscoverResult(parsed.data.discover) ? { kind: 'modern', discover: parsed.data.discover } : null
}

function factsOf(text: string): SavedServerFacts | null {
  const parsed = factsSchema.safeParse(JSON.parse(text))
  if (!parsed.success) return null
  const tools: UpstreamTool[] = []
  for (const tool of parsed.data.tools) {
    if (!isSpecType.Tool(tool)) return null
    tools.push(tool)
  }
  const { prompts: savedPrompts, ...rest } = parsed.data
  const prompts: UpstreamPrompt[] = []
  for (const prompt of savedPrompts ?? []) {
    if (!isSpecType.Prompt(prompt)) return null
    prompts.push(prompt)
  }
  return savedPrompts ? { ...rest, tools, prompts } : { ...rest, tools }
}

export class ServerFactsStore {
  get(key: ServerFactsKey): SavedServerRow | null {
    const row = firstRow(sql`
      SELECT verdict, verdict_at, facts FROM integration_server_facts
      WHERE integration_id = ${key.integrationId} AND user_id = ${key.personKey}
    `, rowSchema)
    if (!row) return null
    try {
      const prior = row.verdict ? priorOf(row.verdict) : null
      return {
        verdict: prior && row.verdict_at !== null ? { prior, checkedAt: row.verdict_at } : null,
        facts: row.facts ? factsOf(row.facts) : null,
      }
    } catch (error) {
      log.warn('integration_server_facts_unreadable', { integrationId: key.integrationId, error: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  saveVerdict(key: ServerFactsKey, prior: PriorDiscovery, checkedAt: number): void {
    const verdict = JSON.stringify(prior)
    this.upsert(key, sql`verdict = ${verdict}, verdict_at = ${checkedAt}`, sql`${verdict}, ${checkedAt}, NULL`, checkedAt)
  }

  saveFacts(key: ServerFactsKey, facts: SavedServerFacts, storedAt: number): boolean {
    const text = JSON.stringify(facts)
    if (Buffer.byteLength(text) > FACTS_MAX_BYTES) {
      log.warn('integration_server_facts_too_large', { integrationId: key.integrationId, bytes: Buffer.byteLength(text) })
      return false
    }
    this.upsert(key, sql`facts = ${text}`, sql`NULL, NULL, ${text}`, storedAt)
    return true
  }

  dropVerdicts(integrationId: string): void {
    runSql(sql`UPDATE integration_server_facts SET verdict = NULL, verdict_at = NULL WHERE integration_id = ${integrationId}`)
  }

  dropVerdict(key: ServerFactsKey): void {
    runSql(sql`
      UPDATE integration_server_facts SET verdict = NULL, verdict_at = NULL
      WHERE integration_id = ${key.integrationId} AND user_id = ${key.personKey}
    `)
  }

  removeAllFor(integrationId: string): void {
    runSql(sql`DELETE FROM integration_server_facts WHERE integration_id = ${integrationId}`)
  }

  private upsert(key: ServerFactsKey, update: SQL, values: SQL, storedAt: number): void {
    runSql(sql`
      INSERT INTO integration_server_facts (integration_id, user_id, verdict, verdict_at, facts, stored_at)
      VALUES (${key.integrationId}, ${key.personKey}, ${values}, ${storedAt})
      ON CONFLICT (integration_id, user_id) DO UPDATE SET ${update}, stored_at = ${storedAt}
    `)
  }
}
