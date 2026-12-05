import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { userIdSchema, userKey } from '@solus/contracts/user'
import type { ScenarioContext } from './scenario'


export async function checkNoOwnerOnCloudMachine(ctx: ScenarioContext, personaIds: string[]): Promise<void> {
  if (ctx.hostKind !== 'cloud') return
  for (const personaId of personaIds) {
    const client = await ctx.as(personaId)
    const info = await client.rpc('connectionsGetServerInfo')
    ctx.check(`oracle/access: ${personaId} is not an owner on the cloud machine`, info.principal !== 'local-owner' && info.principal !== 'remote-owner', `principal=${info.principal}`)
  }
}

export async function checkOwnership(ctx: ScenarioContext, resource: { kind: 'session' | 'work'; id: string }, expectedOwnerKey: string, readers: Record<string, boolean>): Promise<void> {
  for (const [personaId, mayOpen] of Object.entries(readers)) {
    const client = await ctx.as(personaId)
    try {
      const list = await client.rpc('shareGet', { resource })
      ctx.check(`oracle/ownership: ${personaId} sees ${resource.kind} ${resource.id} owned by ${expectedOwnerKey}`, mayOpen && list.ownerKey === expectedOwnerKey, `owner=${list.ownerKey} callerRole=${list.callerRole}`)
    } catch (error) {
      ctx.check(`oracle/ownership: ${personaId} cannot open ${resource.kind} ${resource.id}`, !mayOpen, error instanceof Error ? error.message : String(error))
    }
  }
}

const recordedRunSchema = z.object({
  at: z.number(),
  prompt: z.string(),
  seat: z.object({
    seat: z.discriminatedUnion('kind', [z.object({ kind: z.literal('host-login') }), z.object({ kind: z.literal('user'), userId: userIdSchema })]),
    provider: z.string(),
    home: z.string(),
    envToken: z.string().optional(),
    launch: z.object({ user: z.object({ uid: z.number() }).optional(), env: z.object({ HOME: z.string().optional() }) }).optional(),
  }).nullable(),
  credential: z.string().nullable().optional(),
  tools: z.array(z.string()).optional(),
  conversation: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('start') }),
    z.object({ kind: z.literal('resume'), threadId: z.string() }),
    z.object({ kind: z.literal('fork'), sourceThreadId: z.string(), excludeLatestTurn: z.boolean().optional() }),
  ]).optional(),
})
export type RecordedRun = z.infer<typeof recordedRunSchema>

export function recordedRuns(ctx: Pick<ScenarioContext, 'host'>): RecordedRun[] {
  const file = join(ctx.host.dataDir, 'lab', 'mock-runs.ndjson')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => recordedRunSchema.parse(JSON.parse(line)))
}

export function seatOfRun(run: RecordedRun): string | null {
  if (!run.seat) return null
  return run.seat.seat.kind === 'host-login' ? 'host-login' : userKey(run.seat.seat.userId)
}

export function checkSeatOfRun(ctx: ScenarioContext, promptMarker: string, expectedSeatUserId: string): RecordedRun | undefined {
  const run = recordedRuns(ctx).findLast((candidate) => candidate.prompt.includes(promptMarker))
  if (!run) {
    ctx.check(`oracle/seats: a run for "${promptMarker}" reached the provider`, false, 'no recorded run')
    return undefined
  }
  const actual = seatOfRun(run)
  ctx.check(`oracle/seats: "${promptMarker}" ran on ${expectedSeatUserId}'s seat`, actual === expectedSeatUserId, `seat=${actual ?? 'none'}`)
  return run
}

export async function checkWorkListing(ctx: ScenarioContext, personaId: string, workId: string, expected: boolean): Promise<void> {
  const client = await ctx.as(personaId)
  const works = await client.records.listWorks()
  const listed = works.some((work) => work.id === workId)
  ctx.check(`oracle/listing: ${personaId} ${expected ? 'sees' : 'does not see'} work ${workId} in listWorks`, listed === expected)
}
