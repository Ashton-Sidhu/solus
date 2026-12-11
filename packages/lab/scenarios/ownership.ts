import { expectOk, expectRefused, scenario } from '../src/scenario'
import { checkNoOwnerOnCloudMachine, checkOwnership } from '../src/oracle'
import { PERSONAS } from '../src/personas'

export default scenario('ownership: the creator owns a work and a session, and only the owner deletes', async (ctx) => {
  const alice = await ctx.as('alice')
  const bob = await ctx.as('bob')
  const cara = await ctx.as('cara')
  const bobUserId = PERSONAS.bob.kind === 'org-member' ? PERSONAS.bob.userId : ''

  ctx.step('bob creates a work: he owns it; shared with the organization, every member opens it')
  const work = await bob.records.createWork('Bob\'s doc', 'doc', 'mine', 'mine', undefined, 'claude-code', ctx.cwd)
  const resource = { kind: 'work', id: work.id } as const
  await checkOwnership(ctx, resource, bobUserId, { bob: true, cara: true, alice: true })
  await expectOk(ctx, 'the organization owner opens it', alice.api.getWork({ path: { workId: work.id } }))

  ctx.step('only the owner deletes; an editor through membership cannot')
  await expectRefused(ctx, 'cara, an editor through membership, cannot delete', cara.records.deleteWork(work.id), 'not_found')
  await checkOwnership(ctx, resource, bobUserId, { bob: true, cara: true, alice: true })

  ctx.step('a session is owned by whoever started it; members may watch and stop it')
  await expectOk(ctx, 'bob connects a seat first', bob.rpc('seatConnectToken', { provider: 'claude-code', token: 'lab-token-bob' }))
  const created = await bob.rpc('createHeadlessSession', { prompt: 'hello from bob', provider: 'claude-code', modelId: null, reasoningEffort: 'medium', contextWindow: null, cwd: ctx.cwd })
  const sessionId = created.sessionId
  ctx.check('bob started a session', sessionId.length > 0, sessionId)
  const session = { kind: 'session', id: sessionId } as const
  await checkOwnership(ctx, session, bobUserId, { bob: true, cara: true, alice: true })
  await expectOk(ctx, 'cara watches bob\'s session', cara.rpc('watchSession', { sessionId }))
  await expectOk(ctx, 'cara reads its info', cara.rpc('getSessionInfo', sessionId))
  await expectOk(ctx, 'as an editor cara may stop it', cara.rpc('stopSession', sessionId))

  await checkNoOwnerOnCloudMachine(ctx, ['alice', 'bob', 'cara'])
}, { only: 'cloud' })
