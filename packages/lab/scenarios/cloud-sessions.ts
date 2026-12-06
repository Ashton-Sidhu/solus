import { recordedRuns, seatOfRun } from '../src/oracle'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IpcContext, SessionCtx, SettingsCtx, StatusBarCtx } from '@solus/contracts/types'
import { SOLUS_API_AUDIENCE } from '@solus/contracts/uplink'
import type { WireSessionLoadMessage } from '@solus/contracts/session-history'
import { LabClient } from '../src/client'
import { bootLabHost, type LabHost } from '../src/host'
import { ORGANIZATION_ID, PERSONAS, personaForHost } from '../src/personas'
import { expectNotServed, expectOk, expectRefused, scenario, type ScenarioContext } from '../src/scenario'
import { bootLabSolusApi, createLabDatabase, type SolusApiEngine, type LabSolusApi } from '../src/solus-api'


const RUNNER_HOST_ID = 'labrunnersessions'
const FIRST_PROMPT = '__MOCK_CLOUD__ __MOCK_SLOW__ first turn on the runner'
const SECOND_PROMPT = 'second turn once the runner is back'

async function until<T>(read: () => Promise<T>, accept: (value: T) => boolean, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last = await read()
  while (!accept(last) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    last = await read()
  }
  return last
}

function delegationsHeld(runner: LabHost, since = ''): number {
  const logFile = join(runner.dataDir, 'dev.log')
  if (!existsSync(logFile)) return 0
  return readFileSync(logFile, 'utf8').split('\n').filter((line) => line.includes('"msg":"delegation_held"') && line.includes(`"scope":"organization:${ORGANIZATION_ID}"`) && line.slice(7, 31) >= since).length
}

function promptContext(ctx: ScenarioContext, sessionId: string): IpcContext {
  const session: Partial<SessionCtx> = { sessionId, provider: 'claude-code', agentSessionId: null, status: 'idle', workingDirectory: ctx.cwd, projectPath: ctx.cwd, gitContext: null, worktreeBaseBranch: null, contextWindow: null, permissionMode: 'full-access', preferredModel: null, reasoningEffort: 'medium', fastMode: false, readOnlyReason: null, organizationId: ORGANIZATION_ID }
  const settings: Partial<SettingsCtx> = { activeAgent: 'claude-code', executionPreferences: { rateLimitBehavior: 'queue' } }
  const statusBar: Partial<StatusBarCtx> = { model: 'mock-model', reasoningEffort: 'medium', fastMode: false }
  return { session, settings, statusBar } as IpcContext
}

async function prompt(client: LabClient, ctx: ScenarioContext, sessionId: string, text: string) {
  await client.rpc('watchSession', { sessionId })
  return client.rpc('prompt', promptContext(ctx, sessionId), { prompt: text, clientPromptId: `${sessionId}-${Date.now()}` })
}

interface Proof {
  ctx: ScenarioContext
  tag: string
  service: LabSolusApi
  clients: LabClient[]
}

function cloudClient(proof: Proof, personaId: string, shareSecret?: string): LabClient {
  const client = new LabClient({ persona: personaForHost(personaId, 'api'), hostUrl: proof.service.url, issuer: proof.ctx.issuer, hostId: SOLUS_API_AUDIENCE, hostKind: 'api', shareSecret })
  proof.clients.push(client)
  return client
}

async function memberClient(proof: Proof, runner: LabHost): Promise<LabClient> {
  const member = new LabClient({ persona: personaForHost('alice', 'cloud'), hostUrl: runner.tunnelUrl, issuer: proof.ctx.issuer, hostId: runner.hostId, hostKind: 'cloud' })
  proof.clients.push(member)
  proof.ctx.check(`${proof.tag} alice reaches the runner as a member`, (await member.connect()).ok)
  return member
}

function bootRunner(ctx: ScenarioContext, dataDir?: string): Promise<LabHost> {
  return bootLabHost({ flavor: 'cloud', issuer: ctx.issuer, hostId: RUNNER_HOST_ID, operatedFor: ORGANIZATION_ID, dataDir })
}

async function transcriptOn(client: LabClient, sessionId: string): Promise<WireSessionLoadMessage[]> {
  const page = await client.rpc('loadSessionPage', { sessionId, provider: 'claude-code', turnLimit: 100 })
  return page.messages
}

const rowsOf = (rows: WireSessionLoadMessage[]) => JSON.stringify(rows.map((row) => `${row.role}:${row.content}`))
const isAnswer = (row: WireSessionLoadMessage) => row.role === 'assistant' && row.content.toLowerCase().includes('mock response')

async function streamStep(proof: Proof): Promise<{ runner: LabHost; member: LabClient; alice: LabClient; sessionId: string }> {
  const { ctx, tag } = proof
  ctx.step(`${tag} a runner of the organization starts a slow turn; its rows reach the service as it streams`)
  const runner = await bootRunner(ctx)
  const member = await memberClient(proof, runner)
  const standing = await expectOk(ctx, `${tag} alice reads the runner's standing`, member.rpc('hostOrganizations'))
  ctx.check(`${tag} the runner is a cloud machine, and nobody owns it`, standing?.kind === 'cloud' && standing.owner === null, JSON.stringify(standing && { kind: standing.kind, owner: standing.owner }))
  await expectOk(ctx, `${tag} alice connects her Claude seat`, member.rpc('seatConnectToken', { provider: 'claude-code', token: 'lab-token-alice' }))
  const sessionId = randomUUID()
  await expectOk(ctx, `${tag} alice starts the slow turn`, prompt(member, ctx, sessionId, FIRST_PROMPT))
  const held = await until(async () => delegationsHeld(runner), (count) => count > 0, 10_000)
  ctx.check(`${tag} the runner traded alice's token for one delegation`, held === 1, String(held))
  const alice = cloudClient(proof, 'alice')
  ctx.check(`${tag} alice reaches the service`, (await alice.connect()).ok)
  const streamed = await until(() => transcriptOn(alice, sessionId), (rows) => rows.some((row) => row.role === 'assistant'), 15_000)
  ctx.check(`${tag} the service holds the user row and at least one assistant row before the turn is over`, streamed.some((row) => row.role === 'user' && row.content.includes('first turn')) && streamed.some((row) => row.role === 'assistant'), rowsOf(streamed))
  return { runner, member, alice, sessionId }
}

async function killStep(proof: Proof, runner: LabHost, alice: LabClient, sessionId: string): Promise<void> {
  const { ctx, tag } = proof
  ctx.step(`${tag} the runner is killed mid-turn`)
  await runner.stop({ kill: true })
  const afterKill = await transcriptOn(alice, sessionId)
  ctx.check(`${tag} the transcript mirrored so far is readable with the runner dead`, afterKill.length >= 2 && afterKill.length < 10, `${afterKill.length} rows`)
  const records = await expectOk(ctx, `${tag} alice lists session records`, alice.records.sessionRecordList({}).then((list) => list.records))
  ctx.check(`${tag} the session is listed while the runner is off, naming the runner`, records?.some((record) => record.sessionId === sessionId && record.runnerHostId === RUNNER_HOST_ID) === true)
  const infos = await expectOk(ctx, `${tag} the service describes the session from its record`, alice.rpc('getSessionInfos', [sessionId]))
  ctx.check(`${tag} the description is not null`, !!infos?.[0], JSON.stringify(infos))
}

async function restartStep(proof: Proof, dataDir: string, alice: LabClient, sessionId: string): Promise<LabHost> {
  const { ctx, tag } = proof
  ctx.step(`${tag} the runner restarts on its data directory and alice prompts the session again`)
  const bootedAt = new Date().toISOString()
  const runner = await bootRunner(ctx, dataDir)
  const member = await memberClient(proof, runner)
  await expectOk(ctx, `${tag} alice prompts the session on the runner`, prompt(member, ctx, sessionId, SECOND_PROMPT))
  ctx.check(`${tag} the restarted runner still acts for alice without a new exchange`, delegationsHeld(runner, bootedAt) === 0, String(delegationsHeld(runner, bootedAt)))
  const grown = await until(() => transcriptOn(alice, sessionId), (rows) => rows.some((row) => row.content.includes(SECOND_PROMPT)) && rows.some(isAnswer), 20_000)
  ctx.check(`${tag} the new turn's rows reached the service`, grown.some((row) => row.role === 'user' && row.content.includes(SECOND_PROMPT)) && grown.some(isAnswer), rowsOf(grown))
  const settled = await until(() => alice.records.sessionRecordList({}).then((list) => list.records), (rows) => rows.find((row) => row.sessionId === sessionId)?.status === 'idle', 20_000)
  const record = settled.find((row) => row.sessionId === sessionId)
  ctx.check(`${tag} the record settled to idle`, record?.status === 'idle', JSON.stringify(record))
  return runner
}

async function memberStep(proof: Proof, alice: LabClient, sessionId: string): Promise<void> {
  const { ctx, tag } = proof
  ctx.step(`${tag} a member of the organization reads the transcript too`)
  const bob = cloudClient(proof, 'bob')
  ctx.check(`${tag} bob reaches the service`, (await bob.connect()).ok)
  const bobSees = await expectOk(ctx, `${tag} bob reads the transcript`, transcriptOn(bob, sessionId))
  const aliceSees = await transcriptOn(alice, sessionId)
  ctx.check(`${tag} bob sees the same rows`, (bobSees?.length ?? 0) === aliceSees.length && aliceSees.length > 0, `${bobSees?.length ?? 0} vs ${aliceSees.length}`)
}

async function proveSessions(ctx: ScenarioContext, engine: SolusApiEngine, databaseUrl?: string): Promise<void> {
  const service = await bootLabSolusApi({ issuer: ctx.issuer, engine, databaseUrl })
  const previousRoute = ctx.issuer.workspaceRoute
  ctx.issuer.setWorkspaceRoute(service.url)
  const proof: Proof = { ctx, tag: `[${engine}]`, service, clients: [] }
  let runner: LabHost | null = null
  try {
    const started = await streamStep(proof)
    runner = started.runner
    const resource = { kind: 'session' as const, id: started.sessionId }
    const link = await expectOk(ctx, `${engine}: the session's owner makes an editor link on the runner`, started.member.rpc('shareSetLink', { resource, role: 'editor' }))
    const secret = link?.secret ?? ''
    let guest = cloudClient(proof, 'maya', secret)
    const mirrored = await until(async () => (await guest.connect()).ok || ((guest = cloudClient(proof, 'maya', secret)), false), (ok) => ok, 15_000)
    ctx.check(`${engine}: the link's rows reach the Solus API with the transcript`, mirrored)
    await killStep(proof, runner, started.alice, started.sessionId)
    ctx.check(`${engine}: guest stays on the mirror with runner stopped`, guest.connected)
    ctx.check(`${engine}: guest reads mirrored history`, (await transcriptOn(guest, started.sessionId)).length > 0)
    await expectNotServed(ctx, `${engine}: offline guest prompt is not accepted`, guest.rpc('promptHeadlessSession', { sessionId: started.sessionId, prompt: 'must not run offline', delivery: 'queue', promptId: 'lab-offline' }))
    runner = await restartStep(proof, runner.dataDir, started.alice, started.sessionId)
    ctx.check(`${engine}: guest stays on the mirror while the link is unchanged`, guest.connected)
    const liveGuest = new LabClient({ persona: personaForHost('maya', 'cloud'), hostUrl: runner.tunnelUrl, hostId: runner.hostId, hostKind: 'cloud', shareSecret: secret })
    proof.clients.push(liveGuest)
    ctx.check(`${engine}: guest dials the runner once it is back`, (await liveGuest.connect()).ok)
    const sent = await expectOk(ctx, `${engine}: runner accepts guest prompt`, liveGuest.rpc('promptHeadlessSession', { sessionId: started.sessionId, prompt: 'P4 guest prompt', delivery: 'queue', promptId: 'lab-guest-prompt' }))
    ctx.check(`${engine}: runner acknowledges guest prompt`, !!sent, JSON.stringify(sent))
    const run = await until(async () => recordedRuns({ ...ctx, host: runner! }).find((item) => item.prompt.includes('P4 guest prompt')), (item) => !!item, 15_000)
    ctx.check(`${engine}: guest runs on sharer seat`, !!run && seatOfRun(run) === PERSONAS.alice.userId, run ? String(seatOfRun(run)) : 'no run')
    ctx.check(`${engine}: guest uses the sharer's login on this machine`, !!run?.seat?.home.startsWith(`${runner.dataDir}-seats/`) && run.seat.envToken === 'lab-token-alice', JSON.stringify(run?.seat && { home: run.seat.home, envToken: run.seat.envToken }))
    const reader = guest.connected ? guest : cloudClient(proof, 'maya', secret)
    if (!reader.connected) ctx.check(`${engine}: guest dials the mirror again`, (await reader.connect()).ok)
    const transcript = await until(() => transcriptOn(reader, started.sessionId), (rows) => rows.some((row) => row.content.includes('P4 guest prompt')), 15_000)
    ctx.check(`${engine}: guest prompt reaches cloud transcript`, transcript.some((row) => row.content.includes('P4 guest prompt')))
    const member = await memberClient(proof, runner)
    await member.rpc('shareSetLink', { resource, role: 'viewer' })
    await expectRefused(ctx, 'downgraded guest cannot prompt', liveGuest.rpc('promptHeadlessSession', { sessionId: started.sessionId, prompt: 'must not run as viewer', delivery: 'queue', promptId: 'lab-viewer-prompt' }))

    await memberStep(proof, started.alice, started.sessionId)
  } finally {
    for (const client of proof.clients) client.close()
    await runner?.stop()
    ctx.issuer.setWorkspaceRoute(previousRoute)
    await service.stop()
  }
}

export default scenario('cloud sessions: the transcript in the cloud, a turn that resumes on the runner', async (ctx) => {
  await proveSessions(ctx, 'sqlite')
  const adminUrl = process.env.POSTGRES_ADMIN_URL
  if (!adminUrl) {
    ctx.step('POSTGRES_ADMIN_URL is not set: the Postgres run is skipped')
    return
  }
  const database = await createLabDatabase(adminUrl)
  try {
    await proveSessions(ctx, 'postgres', database.url)
  } finally {
    await database.drop()
  }
}, { only: 'personal' })
