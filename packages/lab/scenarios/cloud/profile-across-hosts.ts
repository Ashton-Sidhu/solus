import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { accountAgentProfileResponseSchema, agentProfileKeyOf, type AgentProfileFileEntry } from '@solus/contracts/agent-profile'
import { integrationToolName } from '@solus/contracts/integration-types'
import type { IpcContext, SessionCtx, SettingsCtx, StatusBarCtx } from '@solus/contracts/types'
import type { LabClient } from '../../src/client'
import { cloudModeScenario, type CloudHost, type CloudScenarioContext } from '../../src/cloud-mode'
import { accountApi, accountMcpServer, ownedRegisteredHost, pullAndRead, type AccountMcp } from '../../src/cloud-fixtures'
import { hostClient, type SignedIn } from '../../src/cloud-sign-in'
import { recordedRuns } from '../../src/oracle'


const PROFILE_PATH = '/v1/agent-profile'

function promptContext(sessionId: string, cwd: string): IpcContext {
  const session: Partial<SessionCtx> = { sessionId, provider: 'claude-code', agentSessionId: null, status: 'idle', workingDirectory: cwd, projectPath: cwd, gitContext: null, worktreeBaseBranch: null, contextWindow: null, permissionMode: 'full-access', preferredModel: null, reasoningEffort: 'medium', fastMode: false, readOnlyReason: null }
  const settings: Partial<SettingsCtx> = { activeAgent: 'claude-code', executionPreferences: { rateLimitBehavior: 'queue' } }
  const statusBar: Partial<StatusBarCtx> = { model: 'mock-model', reasoningEffort: 'medium', fastMode: false }
  return { session, settings, statusBar } as IpcContext
}

async function profileFile(ctx: CloudScenarioContext, alice: SignedIn): Promise<{ skill: string; content: string }> {
  const skill = `lab-skill-${randomBytes(3).toString('hex')}`
  const content = `# ${skill}\n\nA skill from alice's account, applied on each of her hosts.\n`
  const entry: AgentProfileFileEntry = { kind: 'file', provider: 'claude-code', path: `skills/${skill}/SKILL.md`, contentBase64: Buffer.from(content).toString('base64'), hash: createHash('sha256').update(content).digest('hex') }
  const key = agentProfileKeyOf(entry)
  const readProfile = async () => accountAgentProfileResponseSchema.parse(await (await accountApi(ctx.stack, alice, PROFILE_PATH)).json())
  const profile = await readProfile()
  const added = await accountApi(ctx.stack, alice, PROFILE_PATH, { method: 'PATCH', body: { generation: profile.generation, expectedRevision: profile.revision, set: { [key]: entry }, reset: [] } })
  if (!added.ok) throw new Error(`Adding the file to the profile answered ${added.status}: ${await added.text()}`)
  ctx.defer('the file leaves alice\'s profile', async () => {
    const current = await readProfile()
    const removed = await accountApi(ctx.stack, alice, PROFILE_PATH, { method: 'PATCH', body: { generation: current.generation, expectedRevision: current.revision, set: {}, reset: [key] } })
    if (!removed.ok) throw new Error(`Removing the file from the profile answered ${removed.status}`)
  })
  return { skill, content }
}

async function checkPulledOn(ctx: CloudScenarioContext, label: string, host: CloudHost, owner: LabClient, mcp: AccountMcp, file: { skill: string; content: string }): Promise<void> {
  const alice = ctx.stack.personas.alice
  const view = await pullAndRead(ctx, owner, mcp)
  const integration = (await owner.rpc('integrationList')).find((row) => row.id === view.integrationId)
  ctx.check(`${label}: alice's integration list shows the server`, integration !== undefined, JSON.stringify(view))
  ctx.check(`${label}: it is hers (ownerKey her account, role owner)`, integration?.ownerKey === alice.userId && integration.role === 'owner', JSON.stringify(integration && { ownerKey: integration.ownerKey, role: integration.role }))
  ctx.check(`${label}: its connection reads connected, from the cloud`, view.connection?.status === 'connected' && view.connection.source === 'cloud', JSON.stringify(view.connection))
  const applied = join(host.dataDir, 'home', '.claude', 'skills', file.skill, 'SKILL.md')
  ctx.check(`${label}: the profile file is in the host login's Claude home`, existsSync(applied) && readFileSync(applied, 'utf8') === file.content, applied)
  ctx.check(`${label}: that home is inside the host's data directory`, existsSync(applied) && realpathSync(applied).startsWith(`${realpathSync(host.dataDir)}${sep}`), existsSync(applied) ? realpathSync(applied) : 'missing')
}

async function promptNewSession(client: LabClient, host: CloudHost, text: string): Promise<string> {
  const sessionId = randomUUID()
  const cwd = join(host.dataDir, 'project')
  mkdirSync(cwd, { recursive: true })
  await client.rpc('watchSession', { sessionId })
  return client.rpc('prompt', promptContext(sessionId, cwd), { prompt: text, clientPromptId: `${sessionId}-1` }).then(() => 'ok', (error: unknown) => error instanceof Error ? error.message : String(error))
}

export default cloudModeScenario('profile across hosts: one profile on two hosts, and a remote run gets its person\'s MCP tools', async (ctx) => {
  const persona = ctx.stack.personas.alice

  ctx.step('alice registers two hosts and dials each with her host token')
  const a = await ownedRegisteredHost(ctx)
  const b = await ownedRegisteredHost(ctx)
  ctx.check('the two hosts are different registrations', a.hostId !== b.hostId, `${a.hostId} ${b.hostId}`)

  ctx.step('alice puts an MCP server in her profile and its key in her vault, and a skill file in her profile')
  const mcp = await accountMcpServer(ctx, a.alice)
  const file = await profileFile(ctx, a.alice)
  const echoTool = integrationToolName(mcp.slug, 'echo')

  ctx.step('host A and host B each pull her profile')
  await checkPulledOn(ctx, 'host A', a.host, a.owner, mcp, file)
  await checkPulledOn(ctx, 'host B', b.host, b.owner, mcp, file)
  ctx.check('the developer\'s own home did not get the file', !existsSync(join(homedir(), '.claude', 'skills', file.skill)), join(homedir(), '.claude', 'skills', file.skill))

  ctx.step('host B restarts, so it holds no tool list; alice dials it again through its ticket door')
  b.owner.close()
  const hostB = await ctx.restartHost(b.host)
  const remote = hostClient(hostB, b.alice, b.hostId, { asOwner: true })
  ctx.defer('alice closes her socket to host B after its restart', async () => remote.close())
  const dialed = await remote.connect()
  ctx.check('alice passes host B\'s ticket door after the restart', dialed.ok, JSON.stringify(dialed))
  if (!dialed.ok) return
  const refused = hostB.log().filter((entry) => entry.userId === persona.userId && (entry.msg === 'delegation_not_established' || entry.msg === 'delegation_refused'))
  ctx.check('host B kept her personal delegation across the restart', refused.length === 0, JSON.stringify(refused))

  ctx.step('alice prompts a new session on host B; the run reaches the agent with her MCP server\'s tools')
  const seenBefore = mcp.fake.mcpAuthorizations.length
  const aliceMarker = `alice remote run ${randomBytes(3).toString('hex')}`
  const sent = await promptNewSession(remote, hostB, aliceMarker)
  ctx.check('host B admits alice\'s prompt', sent === 'ok', sent)
  const aliceRun = (await ctx.until(() => recordedRuns({ host: hostB }), (runs) => runs.some((run) => run.prompt.includes(aliceMarker)), 20_000)).find((run) => run.prompt.includes(aliceMarker))
  ctx.check('the run reached the mock agent backend', aliceRun !== undefined)
  ctx.check('the run was handed the MCP server\'s tool', aliceRun?.tools?.includes(echoTool) === true, JSON.stringify(aliceRun?.tools?.filter((name) => name.includes('__'))))
  const sinceRestart = mcp.fake.mcpAuthorizations.slice(seenBefore)
  ctx.check('the server was called with alice\'s key', sinceRestart.includes(`Bearer ${mcp.key}`), JSON.stringify(sinceRestart.map((header) => header?.slice(0, 16) ?? 'anonymous')))
  ctx.check('and never anonymously or with another key', sinceRestart.every((header) => header === `Bearer ${mcp.key}`), JSON.stringify(sinceRestart.map((header) => header?.slice(0, 16) ?? 'anonymous')))
})
