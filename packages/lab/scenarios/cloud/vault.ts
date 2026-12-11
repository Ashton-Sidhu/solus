import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { agentProfileKeyOf, type AgentProfileCopy } from '@solus/contracts/agent-profile'
import { VAULT_SIGN_IN_CALLBACK_PATH, refKeyOf, type CredentialRef, type VaultConnection } from '@solus/contracts/vault'
import { httpClient } from '@solus/client-core/http-request'
import { cloudApi, valueOf } from '@solus/client-core/sdk/cloud-api'
import { sessionContext } from '../../src/session-context'
import type { LabClient } from '../../src/client'
import { cloudModeScenario, type CloudHost, type CloudScenarioContext } from '../../src/cloud-mode'
import { deferVaultRemoval, localRpc, profileMcpServer, removeHost, statusOf } from '../../src/cloud-fixtures'
import { accountCloud, hostClient, registerHost, type SignedIn } from '../../src/cloud-sign-in'
import { cookieOf, LAB_PROVIDER_CLIENT } from '../../src/local-cloud'


const GITHUB: CredentialRef = { kind: 'provider', provider: 'github' }

function personSecrets(host: CloudHost): string[] {
  const dir = join(host.dataDir, 'secrets')
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names.filter((name) => /^(github-oauth|google-oauth|atlassian-oauth|integration-token-.+)\.json$/.test(name))
}

async function vaultOf(ctx: CloudScenarioContext, alice: SignedIn): Promise<VaultConnection[]> {
  return valueOf(await accountCloud(ctx.stack, alice).listVaultCredentials()).items
}

const holds = (connections: VaultConnection[], match: (ref: CredentialRef) => boolean) =>
  connections.some((connection) => match(connection.ref) && connection.status === 'connected')

async function signInOn(ctx: CloudScenarioContext, alice: SignedIn, host: CloudHost): Promise<{ hostId: string; owner: LabClient }> {
  const status = await registerHost(ctx, host, alice)
  if (!status.registration.registered) throw new Error('The host did not register')
  const hostId = status.registration.registration.hostId
  ctx.defer(`alice removes host ${hostId} from her account`, async () => {
    await removeHost(ctx.stack, alice, hostId)
  })
  const owner = hostClient(host, alice, hostId, { asOwner: true })
  ctx.defer('alice closes her socket', async () => owner.close())
  const dialed = await owner.connect()
  if (!dialed.ok) throw new Error(`alice could not dial the host: ${JSON.stringify(dialed)}`)
  await owner.rpc('hostAccountConnect', { accessToken: await alice.oauth.accessToken({ kind: 'host', hostId }) ?? '' })
  const held = await ctx.until(() => host.log().some((entry) => entry.msg === 'delegation_held' && entry.userId === alice.persona.userId && !entry.organizationId), (yes) => yes, 20_000)
  if (!held) throw new Error('The host made no personal delegation for alice')
  return { hostId, owner }
}

export default cloudModeScenario('vault: signed in means the account', async (ctx) => {
  const alice = await ctx.signIn('alice')

  ctx.step('alice\'s MCP server is in her profile; no key for it is in her vault')
  const mcp = await profileMcpServer(ctx, alice)
  const mcpRef: CredentialRef = { kind: 'mcp', slug: mcp.slug, serverUrl: mcp.url }
  deferVaultRemoval(ctx, alice, 'the MCP key leaves alice\'s vault', mcpRef)
  ctx.check('her vault holds no key for the server before the link', !holds(await vaultOf(ctx, alice), (ref) => ref.kind === 'mcp' && ref.serverUrl === mcp.url))

  ctx.step('host A is not linked: its local owner keeps the server\'s key on it')
  const hostA = await ctx.bootHost()
  const persona = ctx.stack.personas.alice
  const copy: AgentProfileCopy = { profile: { [agentProfileKeyOf(mcp.entry)]: mcp.entry }, skipped: [] }
  await localRpc(hostA, persona, 'agentProfileApply', copy)
  const record = (await localRpc(hostA, persona, 'integrationList')).find((row) => row.url === mcp.url)
  if (!record) throw new Error('The pushed profile made no integration on host A')
  await localRpc(hostA, persona, 'integrationConnectSubmit', { id: record.id, value: mcp.key })
  const before = personSecrets(hostA)
  ctx.check('host A\'s store holds the MCP key', before.some((name) => name.startsWith('integration-token-')), JSON.stringify(before))

  ctx.step('alice signs in on host A: the host is linked to her account')
  const { hostId: hostIdA, owner: ownerA } = await signInOn(ctx, alice, hostA)
  const linked = await ctx.until(() => hostA.log().some((entry) => entry.msg === 'host_user_linked'), (yes) => yes, 20_000)
  ctx.check('host A\'s user is now her account', linked)
  const uploaded = await ctx.until(() => vaultOf(ctx, alice), (connections) => holds(connections, (ref) => ref.kind === 'mcp' && ref.serverUrl === mcp.url), 30_000)
  ctx.check('her vault holds the MCP key from host A', holds(uploaded, (ref) => ref.kind === 'mcp' && ref.serverUrl === mcp.url))
  ctx.check('the cloud proved the uploaded MCP key with the server', mcp.fake.mcpAuthorizations.includes(`Bearer ${mcp.key}`))
  const after = await ctx.until(async () => personSecrets(hostA), (names) => names.length === 0, 10_000)
  ctx.check('host A keeps no copy of any of her logins (provider, MCP)', after.length === 0, JSON.stringify(after))
  const rowA = (await ownerA.rpc('integrationConnectionList')).find((row) => row.integrationId === record.id)
  ctx.check('host A\'s connection row reads from the account', rowA?.source === 'cloud' && rowA.status === 'connected', JSON.stringify(rowA))

  ctx.step('host B reads the server key from her account')
  const seen = mcp.fake.mcpAuthorizations.length
  const hostB = await ctx.bootHost()
  const { owner: ownerB } = await signInOn(ctx, alice, hostB)
  await ctx.until(() => ownerB.rpc('agentProfilePull').then(() => true, () => false), (pulled) => pulled, 20_000)
  const recordB = (await ownerB.rpc('integrationList')).find((row) => row.url === mcp.url)
  ctx.check('host B has the server from her profile', recordB !== undefined)
  const toolsB = recordB ? await ownerB.rpc('integrationTools', { id: recordB.id }).catch(() => []) : []
  ctx.check('host B lists the server\'s tools', toolsB.some((tool) => tool.name.includes('echo')), JSON.stringify(toolsB.map((tool) => tool.name)))
  const sinceB = mcp.fake.mcpAuthorizations.slice(seen)
  ctx.check('host B called the server with the key from her account', sinceB.length > 0 && sinceB.every((header) => header === `Bearer ${mcp.key}`), `${sinceB.length} calls`)
  ctx.check('host B holds no copy of it', personSecrets(hostB).length === 0, JSON.stringify(personSecrets(hostB)))

  ctx.step('alice connects GitHub on the website; it reaches her host')
  deferVaultRemoval(ctx, alice, 'GitHub leaves alice\'s vault', GITHUB)
  const start = valueOf(await accountCloud(ctx.stack, alice).startVaultSignIn({ body: { ref: GITHUB } }))
  if (start.kind !== 'browser') throw new Error(`GitHub's sign-in did not start in a browser: ${JSON.stringify(start)}`)
  const opened = await fetch(new URL(start.url, ctx.stack.origin), { headers: { cookie: alice.websiteCookie }, redirect: 'manual' })
  const authorize = new URL(opened.headers.get('location') ?? '', ctx.stack.origin)
  ctx.check('the start page sends the browser to GitHub\'s authorize page', authorize.origin === 'https://github.com', authorize.origin)
  const callback = new URL(VAULT_SIGN_IN_CALLBACK_PATH, ctx.stack.origin)
  callback.searchParams.set('code', LAB_PROVIDER_CLIENT.code)
  callback.searchParams.set('state', authorize.searchParams.get('state') ?? '')
  const finished = await fetch(callback, { headers: { cookie: `${alice.websiteCookie}; ${cookieOf(opened)}` }, redirect: 'manual' })
  ctx.check('the callback finishes the sign-in', finished.status < 400, String(finished.status))
  ctx.check('her vault holds GitHub', holds(await vaultOf(ctx, alice), (ref) => ref.kind === 'provider' && ref.provider === 'github'))
  const github = await ownerA.rpc('providerStatus', sessionContext('', {}))
  ctx.check('her host reads GitHub from the account', github.connected && github.login === LAB_PROVIDER_CLIENT.githubLogin, JSON.stringify(github))
  ctx.check('host A still keeps no copy', personSecrets(hostA).length === 0, JSON.stringify(personSecrets(hostA)))

  ctx.step('a token that is not her delegated token reads no provider or MCP key')
  const asHosts = cloudApi(httpClient({ baseUrl: ctx.stack.origin, token: async () => 'lab-hosts-token' }))
  for (const ref of [GITHUB, mcpRef]) {
    const delivery = statusOf(await asHosts.deliverVaultCredential({ path: { credentialKey: refKeyOf(ref) }, body: {} }))
    ctx.check(`the delivery route refuses the hosts token for ${ref.kind}`, delivery === 401, String(delivery))
  }

  ctx.step('the vault keeps no agent login')
  ctx.check('her vault has no agent login', (await vaultOf(ctx, alice)).every((connection) => ['provider', 'mcp'].includes(connection.ref.kind)))
  const seatSave = statusOf(await accountCloud(ctx.stack, alice).saveVaultApiKey({ body: JSON.parse('{"ref":{"kind":"seat","provider":"claude-code"},"key":"{}"}') }))
  ctx.check('the vault refuses a seat ref', seatSave === 400, String(seatSave))
  const seatRoute = await fetch(new URL('/v1/vault/seats', ctx.stack.origin), { headers: { authorization: 'Bearer lab-hosts-token' } })
  ctx.check('Solus Cloud serves no seat route to the host worker', !seatRoute.ok, String(seatRoute.status))

  ctx.step('the account removes host A; after its restart it keeps nothing for alice')
  ownerA.close()
  const removed = await removeHost(ctx.stack, alice, hostIdA)
  ctx.check('Remove host removes it', removed === 'removed', removed)
  const restarted = await ctx.restartHost(hostA)
  const unlinked = await ctx.until(() => restarted.log().some((entry) => entry.msg === 'host_user_unlinked'), (yes) => yes, 30_000)
  ctx.check('host A\'s user is local again', unlinked)
  ctx.check('host A keeps no credential of hers', personSecrets(restarted).length === 0, JSON.stringify(personSecrets(restarted)))
  const rows = await localRpc(restarted, persona, 'integrationConnectionList')
  ctx.check('the local owner has no MCP connection on host A', rows.length === 0, JSON.stringify(rows))
  const githubAfter = await localRpc(restarted, persona, 'providerStatus', sessionContext('', {}))
  ctx.check('the local owner has no GitHub login on host A', !githubAfter.connected, JSON.stringify(githubAfter))
})
