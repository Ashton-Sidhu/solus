import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { failureError, valueOf, type ApiResult } from '@solus/client-core/sdk/cloud-api'
import type { AgentProfileIntegrationEntry } from '@solus/contracts/agent-profile'
import { refKeyOf, type CredentialRef } from '@solus/contracts/vault'
import type { RpcInvokeMethod } from '@solus/contracts/rpc'
import type { SolusAPI } from '@solus/contracts/host-api'
import { uplinkStatusSchema, type DirectoryResponse, type UplinkStatus } from '@solus/contracts/uplink'
import { clientCredential, privateJwkSchema, type PrivateJwk } from '@solus/server/host/host-credential'
import { startFakeServers, type FakeServers } from './fake-servers'
import type { LabClient } from './client'
import { accountCloud, hostClient, localOwnerClient, registerHost, signIn, type HostAddress, type SignedIn } from './cloud-sign-in'
import type { CloudHost, CloudScenarioContext } from './cloud-mode'
import type { CloudPersona, LocalCloudStack } from './local-cloud'


export type DirectoryEntry = DirectoryResponse['hosts'][number]

export const readDirectory = async (stack: LocalCloudStack, signedIn: SignedIn) => valueOf(await accountCloud(stack, signedIn).getHostDirectory())

export async function cloudKeepsSessions(stack: LocalCloudStack, signedIn: SignedIn): Promise<boolean> {
  return (await readDirectory(stack, signedIn)).sessionCloudSync !== false
}

export async function directory(stack: LocalCloudStack, signedIn: SignedIn): Promise<DirectoryEntry[]> {
  return (await readDirectory(stack, signedIn)).hosts
}

export function statusOf(result: ApiResult<unknown>): number | string {
  if (result.kind === 'ok') return 200
  return result.kind === 'problem' ? result.status : result.kind
}

export async function removeHost(stack: LocalCloudStack, signedIn: SignedIn, hostId: string): Promise<'removed' | 'not-found'> {
  const result = await accountCloud(stack, signedIn).deleteHost({ path: { hostId } })
  if (result.kind === 'ok') return 'removed'
  if (result.kind === 'problem' && result.status === 404) return 'not-found'
  throw failureError(result)
}

type RpcArgs<M extends RpcInvokeMethod> = Parameters<SolusAPI[M]>
type RpcResult<M extends RpcInvokeMethod> = Awaited<ReturnType<SolusAPI[M]>>

export async function localRpc<M extends RpcInvokeMethod>(host: HostAddress, persona: CloudPersona, method: M, ...args: RpcArgs<M>): Promise<RpcResult<M>> {
  const client = localOwnerClient(host, persona)
  const dialed = await client.connect()
  if (!dialed.ok) throw new Error(`The local owner could not connect: ${JSON.stringify(dialed)}`)
  try {
    return await client.rpc(method, ...args)
  } finally {
    client.close()
  }
}

export async function uplinkStatus(host: HostAddress, persona: CloudPersona): Promise<UplinkStatus> {
  return uplinkStatusSchema.parse(await localRpc(host, persona, 'uplinkStatus'))
}

export function hostKeyOf(host: CloudHost): { clientId: string; privateJwk: PrivateJwk } | null {
  const file = join(host.dataDir, 'secrets', 'host-credential.json')
  if (!existsSync(file)) return null
  const parsed = z.object({ clientId: z.string(), privateJwk: privateJwkSchema }).safeParse(JSON.parse(readFileSync(file, 'utf8')))
  return parsed.success ? parsed.data : null
}

export async function controlTokenWith(stack: LocalCloudStack, key: { clientId: string; privateJwk: PrivateJwk }): Promise<{ status: number; error: string | null }> {
  const tokenEndpoint = `${stack.origin}/api/auth/oauth2/token`
  const credential = clientCredential({ clientId: key.clientId, privateJwk: key.privateJwk, tokenEndpoint })
  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', connection: 'close' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      resource: 'urn:solus:control',
      scope: 'host:link',
      client_id: key.clientId,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: await credential.assertion(tokenEndpoint),
    }),
  })
  const body = z.object({ error: z.string().optional() }).safeParse(await response.json().catch(() => null))
  return { status: response.status, error: body.success ? body.data.error ?? null : null }
}

export async function asSignedIn(ctx: CloudScenarioContext, signedIn: SignedIn, work: (current: SignedIn) => Promise<void>): Promise<void> {
  if (await signedIn.oauth.accessToken({ kind: 'account' })) return work(signedIn)
  const fresh = await signIn(ctx.stack, signedIn.persona)
  try {
    await work(fresh)
  } finally {
    await fresh.oauth.signOut()
  }
}

export interface OwnedHost {
  alice: SignedIn
  host: CloudHost
  hostId: string
  owner: LabClient
}

export async function ownedRegisteredHost(ctx: CloudScenarioContext, options: { environment?: NodeJS.ProcessEnv } = {}): Promise<OwnedHost> {
  const alice = await ctx.signIn('alice')
  const host = await ctx.bootHost({ environment: options.environment })
  const status = await registerHost(ctx, host, alice)
  if (!status.registration.registered) throw new Error('The host did not register')
  const hostId = status.registration.registration.hostId
  ctx.defer('alice removes the host from her account', () => asSignedIn(ctx, alice, async (signedIn) => {
    await removeHost(ctx.stack, signedIn, hostId)
  }))
  const owner = hostClient(host, alice, hostId, { asOwner: true })
  ctx.defer('alice closes her socket', async () => owner.close())
  const dialed = await owner.connect()
  if (!dialed.ok) throw new Error(`alice could not dial the host: ${JSON.stringify(dialed)}`)
  const token = await alice.oauth.accessToken({ kind: 'host', hostId })
  if (!token) throw new Error('alice has no host token')
  await owner.rpc('hostAccountConnect', { accessToken: token })
  const held = await ctx.until(() => host.log().some((entry) => entry.msg === 'delegation_held' && entry.userId === alice.persona.userId && !entry.organizationId), (yes) => yes)
  if (!held) throw new Error('The host made no personal delegation for alice')
  return { alice, host, hostId, owner }
}

export interface AccountMcp {
  fake: FakeServers
  key: string
  slug: string
  url: string
  entry: AgentProfileIntegrationEntry
}

export async function profileMcpServer(ctx: CloudScenarioContext, alice: SignedIn): Promise<AccountMcp> {
  const fake = await startFakeServers()
  ctx.defer('the fake MCP server stops', () => fake.close())
  const key = `lab-key-${randomBytes(12).toString('hex')}`
  fake.accepted.add(`Bearer ${key}`)
  const slug = `lab-mcp-${randomBytes(3).toString('hex')}`
  const profileKey = `integration:${slug}`
  const entry: AgentProfileIntegrationEntry = { kind: 'integration', slug, name: `Lab MCP ${slug}`, url: fake.mcpUrl, auth: { kind: 'bearer', scheme: 'bearer' }, disabledTools: [] }
  const before = valueOf(await accountCloud(ctx.stack, alice).getAgentProfile())
  valueOf(await accountCloud(ctx.stack, alice).updateAgentProfile({ version: before.version, body: { set: { [profileKey]: entry }, reset: [] } }))
  ctx.defer('the server leaves alice\'s profile', () => asSignedIn(ctx, alice, async (as) => {
    const cloud = accountCloud(ctx.stack, as)
    const current = valueOf(await cloud.getAgentProfile())
    valueOf(await cloud.updateAgentProfile({ version: current.version, body: { set: {}, reset: [profileKey] } }))
  }))
  return { fake, key, slug, url: fake.mcpUrl, entry }
}

export function deferVaultRemoval(ctx: CloudScenarioContext, alice: SignedIn, label: string, ref: CredentialRef): void {
  ctx.defer(label, () => asSignedIn(ctx, alice, async (as) => {
    valueOf(await accountCloud(ctx.stack, as).deleteVaultCredential({ path: { credentialKey: refKeyOf(ref) } }))
  }))
}

export async function accountMcpServer(ctx: CloudScenarioContext, alice: SignedIn): Promise<AccountMcp> {
  const mcp = await profileMcpServer(ctx, alice)
  const ref: CredentialRef = { kind: 'mcp', slug: mcp.slug, serverUrl: mcp.url }
  valueOf(await accountCloud(ctx.stack, alice).saveVaultApiKey({ body: { ref, key: mcp.key } }))
  deferVaultRemoval(ctx, alice, 'alice\'s connection leaves her vault', ref)
  return mcp
}

export interface HostIntegrationView {
  integrationId: string | null
  connection: { status: string; source: string } | null
  tools: string[]
}

export async function pullAndRead(ctx: CloudScenarioContext, owner: LabClient, mcp: AccountMcp): Promise<HostIntegrationView> {
  await ctx.until(() => owner.rpc('agentProfilePull').then(() => true, () => false), (pulled) => pulled, 20_000)
  const integrations = await owner.rpc('integrationList')
  const integration = integrations.find((row) => row.slug === mcp.slug && row.url === mcp.url)
  if (!integration) return { integrationId: null, connection: null, tools: [] }
  const tools = await owner.rpc('integrationTools', { id: integration.id }).catch(() => [])
  const connections = await owner.rpc('integrationConnectionList')
  const connection = connections.find((row) => row.integrationId === integration.id) ?? null
  return {
    integrationId: integration.id,
    connection: connection ? { status: connection.status, source: connection.source } : null,
    tools: tools.map((tool) => tool.name),
  }
}
