import { Database } from 'bun:sqlite'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { WorkspaceRequestError } from '@solus/contracts/solus-api/client'
import { CLIENT_ASSERTION_TYPE, SOLUS_API_AUDIENCE, hostDelegationTokenResponseSchema } from '@solus/contracts/uplink'
import { clientCredential } from '@solus/server/host/host-credential'
import { LabClient } from '../../src/client'
import { cloudKeepsSessions, hostKeyOf, ownedRegisteredHost, removeHost } from '../../src/cloud-fixtures'
import { cloudModeScenario, type CloudHost, type CloudScenarioContext } from '../../src/cloud-mode'
import { hostClient, registerHost, type SignedIn } from '../../src/cloud-sign-in'
import { recordedRuns } from '../../src/oracle'
import { promptContext } from '../../src/portable-hosts'
import { projectFixture, type ProjectFixture } from '../../src/project-fixture'

const THREAD = 'mock-session-001'
const PROJECT_URL = 'https://git.lab.invalid/lab/project.git'
const repositoryRowSchema = z.object({ cloud_scope: z.string(), repository: z.string(), head: z.string().nullable(), synced_turn: z.number(), last_run_host_id: z.string().nullable(), running_host_id: z.string().nullable() })
const scopeRowSchema = z.object({ organization_id: z.string() })
const controlTokenSchema = z.object({ access_token: z.string() })

function cloneFor(host: CloudHost, project: ProjectFixture, name: string): string {
  const home = join(host.dataDir, 'home')
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, '.gitconfig'), `[url "${project.origin}"]\n\tinsteadOf = ${PROJECT_URL}\n`)
  const path = project.clone(name)
  execFileSync('git', ['-C', path, 'remote', 'set-url', 'origin', PROJECT_URL])
  execFileSync('git', ['-C', path, 'config', `url.${project.origin}.insteadOf`, PROJECT_URL])
  return path
}

function apiClient(ctx: CloudScenarioContext, signedIn: SignedIn, organizationId: string, accessToken = () => signedIn.oauth.accessToken({ kind: 'api' })): LabClient {
  const { persona } = signedIn
  return new LabClient({
    persona: { id: persona.name.toLowerCase(), kind: 'org-member', userId: persona.userId, displayName: persona.name, organizationId, organizationRole: persona.organizationRole, teamIds: [] },
    hostUrl: ctx.stack.solusApi.url, hostId: SOLUS_API_AUDIENCE, hostKind: 'api', accessToken,
  })
}

async function statusOf(call: Promise<unknown>): Promise<number | string> {
  try {
    await call
    return 200
  } catch (error) {
    return error instanceof WorkspaceRequestError ? error.status : String(error)
  }
}

async function machineApiToken(ctx: CloudScenarioContext, machine: CloudHost, hostId: string, userId: string, organizationId: string): Promise<string> {
  const key = hostKeyOf(machine)
  if (!key) throw new Error('The machine keeps no key')
  const tokenEndpoint = `${ctx.stack.origin}/api/auth/oauth2/token`
  const credential = clientCredential({ clientId: key.clientId, privateJwk: key.privateJwk, tokenEndpoint })
  const control = await fetch(tokenEndpoint, {
    method: 'POST', headers: { accept: 'application/json', connection: 'close' },
    body: new URLSearchParams({ grant_type: 'client_credentials', resource: 'urn:solus:control', scope: 'host:link', client_id: key.clientId, client_assertion_type: CLIENT_ASSERTION_TYPE, client_assertion: await credential.assertion(tokenEndpoint) }),
  })
  const token = await fetch(`${ctx.stack.origin}/v1/hosts/${hostId}/delegation-token`, {
    method: 'POST', headers: { authorization: `Bearer ${controlTokenSchema.parse(await control.json()).access_token}`, 'content-type': 'application/json', accept: 'application/json', connection: 'close' },
    body: JSON.stringify({ userId, organizationId, resource: SOLUS_API_AUDIENCE }),
  })
  return hostDelegationTokenResponseSchema.parse(await token.json()).access_token
}

// oxlint-disable-next-line eslint/complexity -- One lifecycle owns both machines and every stage of this proof.
export default cloudModeScenario('move session: a personal session moves to an organization and continues on its cloud machine', async (ctx) => {
  const lab = ctx.stack.organizations.lab
  const project = projectFixture()
  ctx.defer('the project fixture is removed', async () => project.stop())
  const a = await ownedRegisteredHost(ctx)
  const { alice } = a
  if (!(await cloudKeepsSessions(ctx.stack, alice))) throw new Error('This scenario needs a local cloud that keeps session copies.')
  const bob = await ctx.signIn('bob')
  const api = new Database(join(ctx.stack.solusApi.dataDir, 'solus.db'), { readonly: true })
  ctx.defer('the database reader closes', async () => api.close())
  const sessionId = randomUUID()
  const rows = () => z.array(repositoryRowSchema).parse(api.query('SELECT * FROM session_repositories WHERE session_id = ?').all(sessionId))
  const scopesOf = (table: string) => [...new Set(z.array(scopeRowSchema).parse(api.query(`SELECT organization_id FROM ${table} WHERE session_id = ?`).all(sessionId)).map((row) => row.organization_id))]
  const aliceApi = apiClient(ctx, alice, lab)
  const bobApi = apiClient(ctx, bob, lab)
  const personal = `person:${alice.persona.userId}`
  const texts = async (client: LabClient) => JSON.stringify((await client.api.request('listSessionMessages', { id: sessionId, query: { limit: 50 } })).items)

  ctx.step('alice runs two turns on her computer')
  const cloneA = cloneFor(a.host, project, 'computer')
  await a.owner.rpc('watchSession', { sessionId })
  await a.owner.rpc('prompt', promptContext(sessionId, cloneA), { prompt: '__MOCK_CLOUD__ __MOCK_WRITE_FILE__ first turn', clientPromptId: `${sessionId}-1` })
  const first = await ctx.until(rows, (found) => found[0]?.synced_turn === 1, 30_000)
  ctx.check('the cloud copy is personal', first.length === 1 && first[0]?.cloud_scope === personal, JSON.stringify(first))
  const listed = await ctx.until(() => aliceApi.records.sessionCloudList([sessionId]), (records) => records.length === 1, 20_000)
  ctx.check('it is in her list of personal copies', listed.length === 1)
  await a.owner.rpc('prompt', promptContext(sessionId, cloneA, THREAD), { prompt: '__MOCK_SLOW__ second turn', clientPromptId: `${sessionId}-2` })
  const running = await ctx.until(rows, (found) => found[0]?.running_host_id === a.hostId, 20_000)
  ctx.check('the cloud knows that the session runs', running[0]?.running_host_id === a.hostId, JSON.stringify(running))
  const whileRunning = await statusOf(aliceApi.records.sessionMove(sessionId))
  ctx.check('a session that runs does not move (409)', whileRunning === 409, String(whileRunning))
  const before = await ctx.until(rows, (found) => found[0]?.synced_turn === 2 && found[0].running_host_id === null, 60_000)
  ctx.check('the cloud has both turns', before[0]?.synced_turn === 2, JSON.stringify(before))
  await ctx.until(() => scopesOf('session_transcripts'), (scopes) => scopes.length > 0, 20_000)
  ctx.check('the transcript is personal', scopesOf('session_transcripts').join() === personal, scopesOf('session_transcripts').join())

  ctx.step('a server becomes a cloud machine of the organization')
  const machine = await ctx.bootHost()
  const address = `https://lab-machine-${randomBytes(4).toString('hex')}.lab.invalid`
  const status = await registerHost(ctx, machine, alice, { organizationId: lab, address })
  if (!status.registration.registered) throw new Error('The machine did not register')
  const machineId = status.registration.registration.hostId
  ctx.defer('alice removes the machine', async () => {
    const removed = await removeHost(ctx.stack, alice, machineId)
    if (removed !== 204 && removed !== 404) throw new Error(`Remove host answered ${removed}`)
  })
  const onMachine = hostClient(machine, alice, machineId, { asOwner: false, organizationId: lab })
  const bobOnMachine = hostClient(machine, bob, machineId, { asOwner: false, organizationId: lab, organizationRole: 'member' })
  ctx.defer('the machine sockets close', async () => { onMachine.close(); bobOnMachine.close() })
  ctx.check('alice and bob reach the machine', (await onMachine.connect()).ok && (await bobOnMachine.connect()).ok)
  await ctx.until(() => machine.log().some((entry) => entry.msg === 'delegation_held' && entry.userId === alice.persona.userId && entry.organizationId === lab), (held) => held, 15_000)
  await onMachine.rpc('seatConnectToken', { provider: 'claude-code', token: 'lab-token-alice' })

  ctx.step('only alice herself moves it')
  const delegated = await machineApiToken(ctx, machine, machineId, alice.persona.userId, lab)
  const byMachine = apiClient(ctx, alice, lab, async () => delegated)
  ctx.check('the machine reads the organization with its token for alice', await statusOf(byMachine.records.sessionRecordList({ scope: 'all' })) === 200)
  ctx.check('the machine cannot move her session (403)', await statusOf(byMachine.records.sessionMove(sessionId)) === 403)
  ctx.check('bob cannot move it (404)', await statusOf(bobApi.records.sessionMove(sessionId)) === 404)
  ctx.check('an unknown session answers 404', await statusOf(aliceApi.records.sessionMove(randomUUID())) === 404)
  ctx.check('it is still personal', rows()[0]?.cloud_scope === personal)

  ctx.step('her computer goes off, then she moves the session')
  a.owner.close()
  await a.host.stop()
  const moved = await aliceApi.records.sessionMove(sessionId)
  ctx.check('the organization owns it and alice stays its owner', moved.organizationId === lab && moved.ownerKey === alice.persona.userId, JSON.stringify({ organizationId: moved.organizationId, ownerKey: moved.ownerKey }))
  ctx.check('the cloud copy moved, with its head', rows().length === 1 && rows()[0]?.cloud_scope === `organization:${lab}` && rows()[0]?.head === before[0]?.head, JSON.stringify(rows()))
  for (const table of ['session_transcripts', 'session_turn_diffs', 'session_digests', 'session_executions', 'session_artifact_copies', 'session_records']) {
    const scopes = scopesOf(table)
    ctx.check(`${table} has no personal row left`, scopes.every((scope) => scope === lab), scopes.join() || 'no rows')
  }
  ctx.check('a second move changes nothing', await statusOf(aliceApi.records.sessionMove(sessionId)) === 200 && rows().length === 1)
  ctx.check('it left her personal list', !(await aliceApi.records.sessionCloudList([sessionId])).length)
  ctx.check('alice reads the conversation in the organization', (await texts(aliceApi)).includes('first turn'))
  ctx.check('bob does not see it', await bobApi.records.sessionRecordGet(sessionId) === null && !(await bobApi.records.sessionRecordList({ scope: 'all' })).records.some((row) => row.sessionId === sessionId))

  ctx.step('she continues on the cloud machine')
  const { projectsBaseDirectory } = await onMachine.rpc('serverGetCapabilities')
  if (!projectsBaseDirectory) throw new Error('The machine names no projects folder')
  const cloneM = join(projectsBaseDirectory, 'project')
  renameSync(cloneFor(machine, project, 'machine'), cloneM)
  cpSync(join(a.host.dataDir, 'lab', 'transcripts'), join(machine.dataDir, 'lab', 'transcripts'), { recursive: true })
  const context = promptContext(sessionId, cloneM, THREAD)
  context.session.organizationId = lab
  const head = rows()[0]!.head!
  await onMachine.rpc('watchSession', { sessionId })
  await onMachine.rpc('prompt', context, { prompt: 'third turn', knownHead: head, sourceHostId: a.hostId, clientPromptId: `${sessionId}-3` })
  const after = await ctx.until(rows, (found) => found.some((row) => row.synced_turn === 3), 45_000)
  ctx.check('the turn saved to the same copy in the organization', after.length === 1 && after[0]?.synced_turn === 3 && after[0].cloud_scope === `organization:${lab}` && after[0].repository === before[0]?.repository && after[0].last_run_host_id === machineId, JSON.stringify(after))
  const runs = recordedRuns({ host: machine })
  ctx.check('the machine resumed the same provider thread', runs.some((run) => run.prompt.includes('third turn') && run.conversation?.kind === 'resume' && run.conversation.threadId === THREAD), JSON.stringify(runs.map((run) => run.conversation)))
  const thread = join(machine.dataDir, 'lab', 'threads', `${THREAD}.jsonl`)
  ctx.check('the machine has the turns of her computer', existsSync(thread) && readFileSync(thread, 'utf8').includes('first turn'))
  const transcript = await ctx.until(() => texts(aliceApi), (text) => text.includes('third turn'), 20_000)
  ctx.check('the organization has the whole conversation', transcript.includes('first turn') && transcript.includes('third turn'))

  ctx.step('it stays private until she shares it')
  const bobSees = async () => ({
    cloud: (await bobApi.records.sessionRecordGet(sessionId)) !== null,
    machine: (await bobOnMachine.records.sessionRecordGet(sessionId).catch(() => null)) !== null,
  })
  ctx.check('bob sees it neither in the cloud nor on the machine', JSON.stringify(await bobSees()) === JSON.stringify({ cloud: false, machine: false }), JSON.stringify(await bobSees()))
  await onMachine.rpc('shareSet', { resource: { kind: 'session', id: sessionId }, entries: [{ subject: { kind: 'organization', id: lab }, role: 'viewer' }] })
  const shared = await ctx.until(bobSees, (sees) => sees.cloud && sees.machine, 20_000)
  ctx.check('after she shares it, bob sees it', shared.cloud && shared.machine, JSON.stringify(shared))

  ctx.step('her computer comes back')
  const restarted = await ctx.restartHost(a.host)
  const owner = hostClient(restarted, alice, a.hostId, { asOwner: true })
  ctx.defer('alice closes the computer socket', async () => owner.close())
  ctx.check('alice reaches it', (await owner.connect()).ok)
  await owner.rpc('watchSession', { sessionId })
  const prompted = await owner.rpc('prompt', promptContext(sessionId, cloneA, THREAD), { prompt: 'turn after the move', clientPromptId: `${sessionId}-4` }).then(() => 'accepted', (error) => String(error))
  await new Promise((resolve) => setTimeout(resolve, 6_000))
  ctx.check('the computer makes no second copy', rows().length === 1 && rows()[0]?.synced_turn === 3, `${prompted} ${JSON.stringify(rows())}`)
  ctx.check('its turn does not go into the organization', !(await texts(aliceApi)).includes('turn after the move') && scopesOf('session_transcripts').join() === lab, scopesOf('session_transcripts').join())
})
