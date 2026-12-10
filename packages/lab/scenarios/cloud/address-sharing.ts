import { once } from 'node:events'
import { connect, createServer, type AddressInfo } from 'node:net'
import { foundHostsOf, joinHosts, type CatalogAnswers } from '@solus/client-core/host-join'
import type { FoundHostAnswer } from '@solus/contracts/settings'
import { directoryResponseSchema, type DirectoryHost } from '@solus/contracts/uplink'
import { cloudModeScenario } from '../../src/cloud-mode'
import { accountApi, asSignedIn, localRpc, removeHost } from '../../src/cloud-fixtures'
import { hostClient, localOwnerClient, registerHost } from '../../src/cloud-sign-in'

const SITE_ORIGIN = 'https://app.lab.example'
const ADDRESS = 'https://alice-mac.lab.example'

function siteCatalog(host: DirectoryHost, answer?: FoundHostAnswer): CatalogAnswers {
  return {
    listings: new Map(), listState: 'ready', credentials: new Map(), learned: new Map(),
    directory: { directoryUrl: 'https://cloud.lab.example', hosts: [host], workspaces: [] },
    foundHostAnswers: answer ? { [host.hostId]: answer } : {},
  }
}

async function startFunnel(localUrl: string): Promise<{ url: string; close(): void }> {
  const server = createServer((incoming) => {
    const outgoing = connect(Number(new URL(localUrl).port), '127.0.0.1')
    incoming.once('data', (first) => {
      const request = first.toString('latin1')
      const headersStart = request.indexOf('\r\n') + 2
      outgoing.write(Buffer.from(`${request.slice(0, headersStart)}Tailscale-Funnel-Request: ?1\r\n${request.slice(headersStart)}`, 'latin1'))
      incoming.pipe(outgoing)
    })
    outgoing.pipe(incoming)
    incoming.on('error', () => outgoing.destroy())
    outgoing.on('error', () => incoming.destroy())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() }
}

export default cloudModeScenario('address-sharing: ask, share, find, connect, withdraw', async (ctx) => {
  const persona = ctx.stack.personas.alice
  const alice = await ctx.signIn('alice')
  const host = await ctx.bootHost()
  const listed = async (): Promise<DirectoryHost> => {
    const response = await accountApi(ctx.stack, alice, '/v1/hosts')
    const entry = directoryResponseSchema.parse(await response.json()).hosts.find((candidate) => candidate.hostId === hostId)
    if (!entry) throw new Error('The directory does not list the host')
    return entry
  }

  ctx.step('alice signs in on her computer, which has an https address')
  const status = await registerHost(ctx, host, alice)
  if (!status.registration.registered) throw new Error('The host did not register')
  const hostId = status.registration.registration.hostId
  ctx.defer('alice removes the host from her account', () => asSignedIn(ctx, alice, async (signedIn) => {
    const removed = await removeHost(ctx.stack, signedIn, hostId)
    if (removed !== 204 && removed !== 404) throw new Error(`Remove host answered ${removed}`)
  }))
  await localRpc(host, persona, 'configUpdate', { publicAddress: ADDRESS })
  const unasked = await localRpc(host, persona, 'hostAddressSharingGet')
  ctx.check('the computer knows the address and has no answer', unasked.answer === 'unasked' && unasked.address === ADDRESS && unasked.reach === 'internet', JSON.stringify(unasked))
  ctx.check('a sign-in shares nothing', (await listed()).routes.length === 0)
  ctx.check('the site cannot connect it', foundHostsOf(siteCatalog(await listed()), new Set(), SITE_ORIGIN)[0]?.isReachable === false)

  ctx.step('alice shares the address')
  const shared = await localRpc(host, persona, 'hostAddressSharingSet', { shared: true })
  ctx.check('the computer says shared', shared.answer === 'shared' && shared.error === null, JSON.stringify(shared))
  const withAddress = await listed()
  ctx.check('the directory has the address', withAddress.routes.length === 1 && withAddress.routes[0]?.url === ADDRESS, JSON.stringify(withAddress.routes))
  ctx.check('the site asks before it connects', foundHostsOf(siteCatalog(withAddress), new Set(), SITE_ORIGIN)[0]?.isReachable === true && joinHosts(siteCatalog(withAddress), 0, SITE_ORIGIN).length === 0)
  ctx.check('Connect gives the site the address to dial', joinHosts(siteCatalog(withAddress, 'connect'), 0, SITE_ORIGIN)[0]?.routes[0]?.url === ADDRESS)
  const carol = await ctx.signIn('carol')
  const carolHosts = directoryResponseSchema.parse(await (await accountApi(ctx.stack, carol, '/v1/hosts')).json()).hosts
  ctx.check('another person does not see it', !carolHosts.some((entry) => entry.hostId === hostId))

  ctx.step('alice connects from another client with only her sign-in')
  const funnel = await startFunnel(host.localUrl)
  ctx.defer('the funnel stops', async () => funnel.close())
  const overFunnel = { ...host, localUrl: funnel.url }
  const owner = hostClient(overFunnel, alice, hostId, { asOwner: true })
  const dialed = await owner.connect()
  ctx.check('the computer admits its owner', dialed.ok, JSON.stringify(dialed))
  const account = await owner.rpc('hostAccountGet')
  ctx.check('the connection does not start the session sync', account.connection === 'unasked', account.connection)
  const carolToken = await carol.oauth.accessToken({ kind: 'host', hostId }).catch(() => null)
  ctx.check('Solus Cloud gives another person no token for it', carolToken === null)
  const anonymous = localOwnerClient(overFunnel, persona)
  const refused = await anonymous.connect()
  ctx.check('the computer refuses a request with no credential', !refused.ok, JSON.stringify(refused))
  anonymous.close()
  const forged = await anonymous.dial({ kind: 'access-token', token: (await carol.oauth.accessToken({ kind: 'account' })) ?? '' })
  ctx.check('the computer refuses another person\'s token', !forged.ok, JSON.stringify(forged))
  anonymous.close()

  ctx.step('the computer restarts')
  owner.close()
  const restarted = await ctx.restartHost(host)
  ctx.check('the answer stays', (await localRpc(restarted, persona, 'hostAddressSharingGet')).answer === 'shared')
  ctx.check('the address stays in the directory', (await listed()).routes[0]?.url === ADDRESS)

  ctx.step('alice stops sharing')
  const withdrawn = await localRpc(restarted, persona, 'hostAddressSharingSet', { shared: false })
  ctx.check('the computer says not shared', withdrawn.answer === 'not-now' && withdrawn.error === null, JSON.stringify(withdrawn))
  ctx.check('the directory has no address', (await listed()).routes.length === 0)

  ctx.step('Local only withdraws a shared address')
  await localRpc(restarted, persona, 'hostAddressSharingSet', { shared: true })
  ctx.check('the address is shared again', (await listed()).routes.length === 1)
  await localRpc(restarted, persona, 'connectionsSetRemoteAccess', { remoteAccess: 'off' }).catch((error) => ctx.step(`the rebind closed the socket: ${String(error)}`))
  ctx.check('the directory has no address', (await ctx.until(listed, (entry) => entry.routes.length === 0)).routes.length === 0)
})
