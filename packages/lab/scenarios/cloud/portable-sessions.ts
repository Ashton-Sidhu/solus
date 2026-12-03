import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cloudModeScenario } from '../../src/cloud-mode'
import { cloudKeepsSessions } from '../../src/cloud-fixtures'
import { hostClient } from '../../src/cloud-sign-in'
import { introducedHosts, promptContext } from '../../src/portable-hosts'
import { recordedRuns } from '../../src/oracle'

// A cloud started with SESSION_CLOUD_SYNC=false keeps no copy: host to host transfer is
// proved in `sessions-without-cloud-copy.ts` instead.
// oxlint-disable-next-line eslint/complexity -- One lifecycle owns both hosts, the API reader, and every stage of this proof.
export default cloudModeScenario('portable sessions: two hosts use one cloud history', async ctx => {
  const { a, b, hostA, hostB, cloneA, cloneB, apiRow: apiRowOf, localRow: localRowOf } = await introducedHosts(ctx)
  if (!(await cloudKeepsSessions(ctx.stack, a.alice))) throw new Error('This scenario needs a local cloud that keeps session copies: run `bun lab up --cloud` without SESSION_CLOUD_SYNC=false.')
  const sessionId = randomUUID()
  const apiRow = (id = sessionId) => apiRowOf(id)
  const localRow = (db: typeof hostA, id = sessionId) => localRowOf(db, id)
  const gitTree = (dataDir: string, repository: string, head: string) => execFileSync('git', ['--git-dir', join(dataDir, 'sessions', 'repositories', `${repository}.git`), 'rev-parse', `${head}^{tree}`], { encoding: 'utf8' }).trim()

  ctx.step('host A changes code and publishes turn 1')
  await a.owner.rpc('watchSession', { sessionId })
  await a.owner.rpc('prompt', promptContext(sessionId, cloneA), { prompt: '__MOCK_WRITE_FILE__ first turn', clientPromptId: `${sessionId}-1` })
  const first = await ctx.until(() => apiRow(), row => !!row?.head && row.synced_turn === 1, 30_000)
  ctx.check('API has the first head and syncedTurn 1', !!first?.head && first.synced_turn === 1, JSON.stringify(first))
  ctx.check('API names host A as lastRunHostId', first?.last_run_host_id === a.hostId, JSON.stringify(first))
  const onA = localRow(hostA)
  ctx.check('host A committed one turn', onA?.turn_count === 1, JSON.stringify(onA))

  ctx.step('host A stops; host B prepares and resumes the same session')
  a.owner.close()
  await a.host.stop()
  const prepared = await b.owner.rpc('sessionPrepare', { sessionId, knownHead: first!.head, sourceHostId: a.hostId })
  ctx.check('host B starts preparation from the cloud', prepared.state === 'started', JSON.stringify(prepared))
  const ready = await ctx.until(() => localRow(hostB), row => row?.head === first?.head, 30_000)
  ctx.check('host B received the first head', ready?.head === first?.head, JSON.stringify(ready))
  ctx.check('turn 1 has the same repository tree on both hosts', !!onA?.head && !!ready?.head && gitTree(a.host.dataDir, onA.repository, onA.head) === gitTree(b.host.dataDir, ready.repository, ready.head))
  const threadA = readFileSync(join(a.host.dataDir, 'lab', 'threads', 'mock-session-001.jsonl'), 'utf8')
  const threadB = readFileSync(join(b.host.dataDir, 'lab', 'threads', 'mock-session-001.jsonl'), 'utf8')
  ctx.check('host B imported the same provider thread file', threadB === threadA)
  await b.owner.rpc('watchSession', { sessionId })
  await b.owner.rpc('prompt', promptContext(sessionId, cloneB, 'mock-session-001'), { prompt: 'second turn', knownHead: first!.head, sourceHostId: a.hostId, clientPromptId: `${sessionId}-2` })
  const second = await ctx.until(() => apiRow(), row => row?.synced_turn === 2, 30_000)
  ctx.check('API still has one session id and two turns', second?.synced_turn === 2, JSON.stringify(second))
  ctx.check('API names host B as lastRunHostId', second?.last_run_host_id === b.hostId, JSON.stringify(second))
  const runsB = recordedRuns({ host: b.host })
  ctx.check('host B resumed the original provider thread', runsB.some(run => run.prompt.includes('second turn') && run.conversation?.kind === 'resume' && run.conversation.threadId === 'mock-session-001'), JSON.stringify(runsB.map(run => run.conversation)))

  ctx.step('host A restarts and gets turn 2 from the cloud before turn 3')
  const restarted = await ctx.restartHost(a.host)
  const ownerA = hostClient(restarted, a.alice, a.hostId, { asOwner: true })
  ctx.defer('alice closes the restarted host A socket', async () => ownerA.close())
  ctx.check('alice reconnects to host A', (await ownerA.connect()).ok)
  await ownerA.rpc('watchSession', { sessionId })
  await ownerA.rpc('prompt', promptContext(sessionId, cloneA, 'mock-session-001'), { prompt: 'third turn', knownHead: second!.head, sourceHostId: b.hostId, clientPromptId: `${sessionId}-3` })
  const third = await ctx.until(() => apiRow(), row => row?.synced_turn === 3, 30_000)
  ctx.check('API has three turns after A syncs and runs', third?.synced_turn === 3 && third.last_run_host_id === a.hostId, JSON.stringify(third))

  ctx.step('host B forks from the newest turn on host A')
  const forkId = randomUUID()
  await b.owner.rpc('watchSession', { sessionId: forkId })
  await b.owner.rpc('prompt', promptContext(forkId, cloneB, 'mock-session-001', true), { prompt: 'fork on B', forkSourceSessionId: sessionId,
    knownHead: third!.head, sourceHostId: a.hostId, clientPromptId: `${forkId}-1` })
  const fork = await ctx.until(() => localRow(hostB, forkId), row => !!row?.head, 30_000)
  ctx.check('fork runs under its own session id after source sync', !!fork?.head && forkId !== sessionId, JSON.stringify(fork))
})
