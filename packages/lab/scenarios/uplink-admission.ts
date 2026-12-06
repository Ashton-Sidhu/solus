import { scenario } from '../src/scenario'

export default scenario('uplink admission: credential in the handshake, expiry disconnect', async (ctx) => {
  const person = ctx.hostKind === 'personal' ? 'alice' : 'bob'
  ctx.step('a grant in the handshake admits the socket, and admits another while it lives')
  const bob = ctx.client(person)
  const credential = await bob.credential()
  const admitted = await bob.dial(credential)
  ctx.check('the first socket is admitted', admitted.ok, JSON.stringify(admitted))
  const replayed = ctx.client(person)
  const again = await replayed.dial(credential)
  ctx.check('the same grant admits a second socket', again.ok, JSON.stringify(again))

  if (ctx.hostKind === 'cloud') {
    ctx.step('no credential is not admitted on the proxied listener')
    const bare = ctx.client('bob')
    const bareOutcome = await bare.dial(undefined)
    ctx.check('a credential-free dial is refused on the tunnel route', !bareOutcome.ok, JSON.stringify(bareOutcome))
    bare.close()
  }

  ctx.step('a socket ends when its grant expires')
  const shortLived = ctx.client(ctx.hostKind === 'personal' ? 'alice' : 'cara', { grantTtlSeconds: 2 })
  const dialed = await shortLived.connect()
  ctx.check('a two-second grant admits', dialed.ok, JSON.stringify(dialed))
  if (dialed.ok) {
    const startedAt = Date.now()
    try {
      await shortLived.waitForDisconnect(6_000)
      ctx.check('the host ended the socket near the grant expiry', Date.now() - startedAt <= 4_000, `${Date.now() - startedAt} ms`)
    } catch (error) {
      ctx.check('the host ended the socket near the grant expiry', false, error instanceof Error ? error.message : String(error))
    }
  }

  const stranger = ctx.client('bob')
  if (ctx.hostKind === 'personal') {
    ctx.step('a personal host refuses a member of an organization')
    const refused = await stranger.connect()
    ctx.check('bob, a member, is not admitted to alice\'s personal host', !refused.ok, JSON.stringify(refused))
  } else {
    ctx.step('a grant for a member of the organization is admitted as a member')
    await stranger.connect()
    const info = await stranger.rpc('connectionsGetServerInfo')
    ctx.check('bob is an organization member on the wire', info.principal === 'org-member', info.principal)
  }
  bob.close(); replayed.close(); shortLived.close(); stranger.close()
})
