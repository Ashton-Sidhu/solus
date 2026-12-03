import { expectOk, expectRefused, scenario } from '../src/scenario'
import { checkNoOwnerOnCloudMachine, checkOwnership } from '../src/oracle'
import { ORGANIZATION_ID, PERSONAS } from '../src/personas'

/**
 * Phase 1 exit (plan §9, §3.4 ownership): the creator owns a resource, sessions
 * included, and ownership never moves to another person (plans/029 decision 2);
 * only the owner deletes; a member is an editor through the
 * organization row (a cloud machine starts a resource with one, a personal host
 * needs the owner to share; decision 2026-09-16); a cloud machine has no owner person.
 */
export default scenario('ownership: the creator owns a work and a session, and only the owner deletes', async (ctx) => {
  const alice = await ctx.as('alice')
  const bob = await ctx.as('bob')
  const cara = await ctx.as('cara')
  const bobUserId = PERSONAS.bob.kind === 'org-member' ? PERSONAS.bob.userId : ''

  ctx.step('bob creates a work: he owns it; shared with the organization, every member opens it')
  const work = await bob.records.createWork('Bob\'s doc', 'doc', 'mine', 'mine', undefined, 'claude-code', ctx.cwd)
  const resource = { kind: 'work', id: work.id } as const
  if (ctx.hostKind === 'personal') {
    await bob.rpc('shareSet', { resource, entries: [{ subject: { kind: 'organization', id: ORGANIZATION_ID }, role: 'editor' }] })
  }
  await checkOwnership(ctx, resource, bobUserId, { bob: true, cara: true, alice: true })
  await expectOk(ctx, 'the organization owner opens it on either flavor', alice.api.request('getWork', { id: work.id }))

  ctx.step('only the owner deletes; an editor through membership cannot')
  await expectRefused(ctx, 'cara, an editor through membership, cannot delete', cara.records.deleteWork(work.id), 'NOT_FOUND')
  await checkOwnership(ctx, resource, bobUserId, { bob: true, cara: true, alice: true })

  ctx.step('a session is owned by whoever started it; members may watch and stop it')
  // A member's turn runs on their own seat (Step 2): bob needs one before he can start a session.
  await expectOk(ctx, 'bob connects a seat first', bob.rpc('seatConnectToken', { provider: 'claude-code', token: 'lab-token-bob' }))
  const created = await bob.rpc('createHeadlessSession', { prompt: 'hello from bob', provider: 'claude-code', modelId: null, reasoningEffort: 'medium', contextWindow: null, cwd: ctx.cwd })
  // The session id names a session everywhere; the provider thread id is a locator only (docs/plans/session-identity.md).
  const sessionId = created.sessionId
  ctx.check('bob started a session', sessionId.length > 0, sessionId)
  const session = { kind: 'session', id: sessionId } as const
  if (ctx.hostKind === 'personal') {
    await bob.rpc('shareSet', { resource: session, entries: [{ subject: { kind: 'organization', id: ORGANIZATION_ID }, role: 'editor' }] })
  }
  await checkOwnership(ctx, session, bobUserId, { bob: true, cara: true, alice: true })
  await expectOk(ctx, 'cara watches bob\'s session', cara.rpc('watchSession', { sessionId }))
  await expectOk(ctx, 'cara reads its info', cara.rpc('getSessionInfo', sessionId))
  await expectOk(ctx, 'as an editor cara may stop it', cara.rpc('stopSession', sessionId))

  await checkNoOwnerOnCloudMachine(ctx, ['alice', 'bob', 'cara'])
})
