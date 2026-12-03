import { randomUUID } from 'node:crypto'
import { cloudModeScenario } from '../../src/cloud-mode'
import { cloudKeepsSessions } from '../../src/cloud-fixtures'
import { introducedHosts, promptContext } from '../../src/portable-hosts'

/**
 * A control plane that keeps no session copies (`SESSION_CLOUD_SYNC=false`,
 * docs/session-cloud-copy.md): a session moves from host to host directly, and a host
 * that is off cannot give it. Run it against `SESSION_CLOUD_SYNC=false bun lab up --cloud`.
 */
export default cloudModeScenario('sessions without a cloud copy: hosts give sessions to each other', async ctx => {
  const { a, b, hostA, hostB, cloneA, apiRow, localRow } = await introducedHosts(ctx)
  if (await cloudKeepsSessions(ctx.stack, a.alice)) throw new Error('This scenario needs a local cloud that keeps no session copies: run `SESSION_CLOUD_SYNC=false bun lab up --cloud`.')

  ctx.step('host B gets a new session from host A')
  const directId = randomUUID()
  await a.owner.rpc('watchSession', { sessionId: directId })
  await a.owner.rpc('prompt', promptContext(directId, cloneA), { prompt: 'direct transfer', clientPromptId: `${directId}-1` })
  const directA = await ctx.until(() => localRow(hostA, directId), row => !!row?.head, 15_000)
  ctx.check('host A has a local head', !!directA?.head)
  ctx.check('API has no head for the session', apiRow(directId)?.head == null)
  await b.owner.rpc('watchSession', { sessionId: directId })
  const directPrepare = await b.owner.rpc('sessionPrepare', { sessionId: directId, knownHead: directA!.head, sourceHostId: a.hostId })
  ctx.check('host B starts the direct transfer', directPrepare.state === 'started')
  const directB = await ctx.until(() => localRow(hostB, directId), row => row?.head === directA?.head, 30_000)
  ctx.check('host B got the repository from host A in chunks', directB?.head === directA?.head, JSON.stringify(directB))

  ctx.step('with host A stopped, host B reports source-offline')
  const offlineId = randomUUID()
  await a.owner.rpc('watchSession', { sessionId: offlineId })
  await a.owner.rpc('prompt', promptContext(offlineId, cloneA), { prompt: 'offline source', clientPromptId: `${offlineId}-1` })
  const offlineA = await ctx.until(() => localRow(hostA, offlineId), row => !!row?.head, 15_000)
  a.owner.close()
  await a.host.stop()
  await b.owner.rpc('watchSession', { sessionId: offlineId })
  await b.owner.rpc('sessionPrepare', { sessionId: offlineId, knownHead: offlineA!.head, sourceHostId: a.hostId })
  const failed = await ctx.until(() => b.owner.received('session.eventReceived').find(event => event.payload.sessionId === offlineId && event.payload.event.type === 'status_card' && event.payload.event.card.status === 'error'), event => !!event, 30_000)
  ctx.check('the client gets typed source-offline', failed?.payload.event.type === 'status_card' && failed.payload.event.card.syncFailureReason === 'source-offline', JSON.stringify(failed?.payload.event))
})
