import { z } from 'zod'
import { hostClient, registerHost } from '../../src/cloud-sign-in'
import { cloudModeScenario } from '../../src/cloud-mode'
import { removeHost } from '../../src/cloud-fixtures'

const serverInfoSchema = z.object({ principal: z.string() })

export default cloudModeScenario('cloud sign-in: identity, registration without a link, a personal delegation', async (ctx) => {
  const alice = ctx.stack.personas.alice

  ctx.step('alice signs in: website password, then authorization code + PKCE as solus-desktop')
  const signedIn = await ctx.signIn('alice')
  const state = signedIn.oauth.state()
  ctx.check('the client is signed in', state.kind === 'signed-in', state.kind)
  if (state.kind !== 'signed-in') return
  ctx.check('the ID token names alice (sub)', state.identity.sub === alice.userId, `${state.identity.sub} vs ${alice.userId}`)
  ctx.check('the ID token carries her verified email', state.identity.email === alice.email && state.identity.emailVerified, `${state.identity.email} verified=${state.identity.emailVerified}`)
  await signedIn.oauth.refreshIdentity()
  const fromUserinfo = signedIn.oauth.state()
  ctx.check('/userinfo, read with an account token, gives the same person', fromUserinfo.kind === 'signed-in' && fromUserinfo.identity.sub === alice.userId && fromUserinfo.identity.name === alice.name)

  ctx.step('alice registers a new host with an account ticket')
  const host = await ctx.bootHost()
  const status = await registerHost(ctx, host, signedIn)
  ctx.check('the host is registered', status.registration.registered)
  if (!status.registration.registered) return
  const hostId = status.registration.registration.hostId
  ctx.defer('alice removes the host from her account', () => removeHost(ctx.stack, signedIn, hostId))
  ctx.check('the registration names the local cloud as issuer', status.registration.registration.issuer === ctx.stack.origin, status.registration.registration.issuer)
  ctx.check('the desktop identity has no public route', !status.link.linked)

  ctx.step('alice dials the host with an access token for its audience')
  const client = hostClient(host, signedIn, hostId, { asOwner: true })
  ctx.defer('alice closes her socket', async () => client.close())
  const dialed = await client.connect()
  ctx.check('the ticket door admits her token and the socket opens', dialed.ok, JSON.stringify(dialed))
  if (!dialed.ok) return
  const info = serverInfoSchema.parse(await client.rpc('connectionsGetServerInfo'))
  ctx.check('the host sees her as its remote owner', info.principal === 'remote-owner', info.principal)

  ctx.step('a dial alone does not connect the host to her account')
  const quiet = await ctx.until(() => host.log().some((entry) => entry.msg === 'delegation_held'), (yes) => yes, 3_000)
  ctx.check('the host made no delegation from the dial', !quiet)
  const before = await client.rpc('hostAccountGet')
  ctx.check('the host has not been asked yet', before.kind === 'signed-out' && before.connection === 'unasked', JSON.stringify(before))

  ctx.step('alice connects the host to her account, and the host trades her token for a personal delegation')
  const token = await signedIn.oauth.accessToken({ kind: 'host', hostId })
  const connected = await client.rpc('hostAccountConnect', { accessToken: token ?? '' })
  ctx.check('the host says it is connected', connected.kind === 'signed-in' && connected.connection === 'connected', JSON.stringify(connected))
  const held = await ctx.until(() => host.log().find((entry) => entry.msg === 'delegation_held' && entry.userId === alice.userId), (entry) => entry !== undefined)
  ctx.check('the host holds alice\'s delegation', held !== undefined)
  ctx.check('it is the owner\'s delegation, in no organization', held !== undefined && !held.organizationId, JSON.stringify(held))
  const refused = host.log().filter((entry) => entry.msg === 'delegation_refused')
  ctx.check('no delegation was refused', refused.length === 0, JSON.stringify(refused))
})
