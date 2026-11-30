import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { continueHostAnswers, type SessionContinuation } from '@solus/contracts/session-continuation'
import type { IpcContext, SessionCtx, StatusBarCtx, WireNormalizedEvent } from '@solus/contracts/types'
import { cloudModeScenario, type CloudHost, type CloudScenarioContext, type HostLogEntry } from '../../src/cloud-mode'
import { directory, localRpc, ownedRegisteredHost } from '../../src/cloud-fixtures'
import { hostClient, type SignedIn } from '../../src/cloud-sign-in'
import type { LabClient } from '../../src/client'
import { projectFixture } from '../../src/project-fixture'
import { recordedRuns } from '../../src/oracle'

/**
 * Continue on another host (docs/plans/continue-on-another-host.md), host to host.
 * Host A reaches host B; B does not reach A. The source host A checkpoints the
 * session, pushes its repository to B, starts B's sync, follows it, and writes
 * `continued`. Run with `SOLUS_SESSION_STORAGE=off`, so no cloud copy can carry
 * the session in place of the push.
 */

/** A prompt's context. `newWorktreeFrom` makes the first turn start the session in a worktree of its own, from that branch. */
function promptContext(sessionId: string, cwd: string, threadId: string, newWorktreeFrom: string | null = null): IpcContext {
  const session: Partial<SessionCtx> = { sessionId, provider: 'claude-code', agentSessionId: threadId, status: 'idle', workingDirectory: cwd, projectPath: cwd,
    gitContext: null, worktreeBaseBranch: newWorktreeFrom, contextWindow: null, permissionMode: 'full-access',
    preferredModel: null, reasoningEffort: 'medium', fastMode: false, readOnlyReason: null, organizationId: undefined, forked: false }
  const settings = { activeAgent: 'claude-code', executionPreferences: { rateLimitBehavior: 'queue' } }
  const statusBar: Partial<StatusBarCtx> = { model: 'mock-model', reasoningEffort: 'medium', fastMode: false }
  // SAFETY: these are the prompt fields the host reads; the Lab's portable-sessions scenario sends the same shape.
  return { session, settings, statusBar } as IpcContext
}

/** The project's address, as a person's hosts know it. The Lab serves no HTTPS: each host's git maps it to the local bare origin. */
const PROJECT_URL = 'https://git.lab.invalid/lab/project.git'

/** Each host's own git config (its `HOME` is in its data directory) maps `PROJECT_URL` to the bare origin, as a mirror would. */
function serveProjectTo(host: CloudHost, origin: string): void {
  const home = join(host.dataDir, 'home')
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, '.gitconfig'), `[url "${origin}"]\n\tinsteadOf = ${PROJECT_URL}\n`)
}

/**
 * A stand-in `claude` CLI that says it is signed in. The agent backend is the Lab's
 * mock, but a target's readiness asks the real CLI (`claude auth status`), which is
 * signed out under a Lab host's own `HOME`. No credential is involved.
 */
function signedInClaude() {
  const bin = mkdtempSync(join(tmpdir(), 'solus-lab-claude-'))
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\ncase "$1 $2" in\n  "auth status") echo \'{"loggedIn":true}\'; exit 0 ;;\n  "--version "*) echo "2.1.0 (Claude Code)"; exit 0 ;;\nesac\nexit 0\n')
  chmodSync(join(bin, 'claude'), 0o755)
  const environment: NodeJS.ProcessEnv = { PATH: `${bin}:${process.env.PATH ?? ''}` }
  return { environment, stop: () => rmSync(bin, { recursive: true, force: true }) }
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', ...args], { encoding: 'utf8' }).trim()
const fileText = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null)
const threadText = (host: CloudHost, threadId: string) => fileText(join(host.dataDir, 'lab', 'threads', `${threadId}.jsonl`))

/** The events of one session that a client received, in order. */
function sessionEvents(client: LabClient, sessionId: string): WireNormalizedEvent[] {
  return client.received('session.eventReceived').filter((event) => event.payload.sessionId === sessionId).map((event) => event.payload.event)
}

/** Each `session_continuation` state a client received for a session (null for a cleared row). */
function continuationStates(client: LabClient, sessionId: string): Array<SessionContinuation['state'] | null> {
  return sessionEvents(client, sessionId).flatMap((event) => event.type === 'session_continuation' ? [event.continuation?.state ?? null] : [])
}

const isEnd = (event: WireNormalizedEvent) => event.type === 'status_change' && (event.status === 'idle' || event.status === 'completed' || event.status === 'failed')
const isRunning = (event: WireNormalizedEvent) => event.type === 'status_change' && event.status === 'running'

/** The session's last status is an end. A queued prompt that follows a turn at once adds no end of its own. */
function isSettled(client: LabClient, sessionId: string): boolean {
  const last = sessionEvents(client, sessionId).filter((event) => event.type === 'status_change').at(-1)
  return !!last && isEnd(last)
}

/** Whether the host's agent was handed a run with this prompt (the mock records each run it gets). */
const ranOn = (host: CloudHost, prompt: string) => recordedRuns({ host }).some((run) => run.prompt === prompt)

interface Hosts {
  ctx: CloudScenarioContext
  alice: SignedIn
  a: { host: CloudHost; hostId: string; installationId: string; owner: LabClient }
  b: { host: CloudHost; hostId: string; installationId: string; owner: LabClient }
}

/** alice on a host's ticket door as its remote owner, closed at the end. */
async function ownerOn(ctx: CloudScenarioContext, alice: SignedIn, host: CloudHost, hostId: string, what: string): Promise<LabClient> {
  const client = hostClient(host, alice, hostId, { asOwner: true })
  ctx.defer(`${what} closes`, async () => client.close())
  const dialed = await client.connect()
  if (!dialed.ok) throw new Error(`${what} could not dial: ${JSON.stringify(dialed)}`)
  return client
}

/**
 * One ended turn on A in a new session, in a worktree of its own made from the
 * project's `main` (as Solus starts a session in a project), on its own provider
 * thread, so each session's thread file on B is its own. `cwd` is the session's worktree.
 */
async function startedSession(h: Hosts, project: string, tag: string, prompt: string): Promise<{ sessionId: string; threadId: string; cwd: string }> {
  const sessionId = randomUUID()
  const threadId = `thread-${tag}`
  await h.a.owner.rpc('watchSession', { sessionId })
  const from = sessionEvents(h.a.owner, sessionId).length
  await h.a.owner.rpc('prompt', promptContext(sessionId, project, threadId, 'main'), { prompt, clientPromptId: `${sessionId}-1` })
  await h.ctx.until(() => sessionEvents(h.a.owner, sessionId).slice(from).some(isEnd), (ended) => ended, 30_000)
  const info = await h.ctx.until(() => infoOn(h.a.owner, sessionId), (meta) => !!meta?.head && !!meta.cwd, 15_000)
  const cwd = info?.cwd ?? ''
  if (!cwd || cwd === project) throw new Error(`The session ${tag} did not start in a worktree of its own: ${cwd}`)
  return { sessionId, threadId, cwd }
}

/** A slow turn (`__MOCK_SLOW__`, about 3 s) on A that is running when this returns. */
async function runningTurn(h: Hosts, sessionId: string, cwd: string, threadId: string, label: string): Promise<number> {
  const from = sessionEvents(h.a.owner, sessionId).length
  await h.a.owner.rpc('prompt', promptContext(sessionId, cwd, threadId), { prompt: `__MOCK_SLOW__ ${label}`, clientPromptId: `${sessionId}-${label}` })
  await h.ctx.until(() => sessionEvents(h.a.owner, sessionId).slice(from).some(isRunning), (running) => running, 15_000)
  return from
}

async function infoOn(client: LabClient, sessionId: string) {
  const [info] = await client.rpc('getSessionInfos', [sessionId])
  return info ?? null
}

/** The state of a continuation, as a fresh watch reply on host A gives it. */
async function watchedState(client: LabClient, sessionId: string): Promise<SessionContinuation['state'] | null> {
  return (await client.rpc('watchSession', { sessionId })).continuation?.state ?? null
}

// oxlint-disable-next-line eslint/complexity -- One lifecycle owns both hosts and every stage of this proof.
export default cloudModeScenario('continue on another host: push to a host that cannot dial back', async (ctx) => {
  const project = projectFixture()
  ctx.defer('the project fixture is removed', async () => project.stop())
  const claude = signedInClaude()
  ctx.defer('the stand-in claude CLI is removed', async () => claude.stop())
  const ownedA = await ownedRegisteredHost(ctx, { environment: claude.environment })
  const ownedB = await ownedRegisteredHost(ctx, { environment: claude.environment })
  const alice = ownedA.alice
  const listed = await directory(ctx.stack, alice)
  const aInstallation = listed.find((host) => host.hostId === ownedA.hostId)!.installationId
  const bInstallation = listed.find((host) => host.hostId === ownedB.hostId)!.installationId

  ctx.step('1. A reaches B; B does not reach A')
  // Both hosts are introduced, so each holds the other's identity key; then B forgets A.
  // A forgotten host has no key on B (its `http:` route cannot prove itself), and the
  // host mesh never introduces a forgotten pair again. B restarts, so it keeps no
  // connection or learned key from before.
  const fromA = await localRpc(ownedA.host, alice.persona, 'hostIntroductionIssue', { installationId: bInstallation, label: 'host B' })
  const fromB = await localRpc(ownedB.host, ownedB.alice.persona, 'hostIntroductionIssue', { installationId: aInstallation, label: 'host A' })
  await localRpc(ownedA.host, alice.persona, 'hostIntroductionAccept', { introduction: fromB, grantedDeviceId: fromA.deviceId })
  await localRpc(ownedB.host, ownedB.alice.persona, 'hostIntroductionAccept', { introduction: fromA, grantedDeviceId: fromB.deviceId })
  const forgot = await localRpc(ownedB.host, ownedB.alice.persona, 'hostIntroductionForget', { installationId: aInstallation })
  ctx.check('B forgets its introduction to A', forgot.forgotten)
  ownedB.owner.close()
  const bHost = await ctx.restartHost(ownedB.host)
  const h: Hosts = {
    ctx, alice,
    a: { host: ownedA.host, hostId: ownedA.hostId, installationId: aInstallation, owner: ownedA.owner },
    b: { host: bHost, hostId: ownedB.hostId, installationId: bInstallation, owner: await ownerOn(ctx, ownedB.alice, bHost, ownedB.hostId, 'alice on restarted B') },
  }
  const probeId = randomUUID()
  const fromAView = await ctx.until(() => h.a.owner.rpc('sessionContinuationTargets', { sessionId: probeId }), (answer) => answer.targets.some((target) => target.hostId === bInstallation && target.reason === null), 20_000)
  const bOnA = fromAView.targets.find((target) => target.hostId === bInstallation)
  ctx.check('A lists B as a target it reaches', bOnA?.reason === null, JSON.stringify(fromAView.targets))
  const fromBView = await h.b.owner.rpc('sessionContinuationTargets', { sessionId: probeId })
  const aOnB = fromBView.targets.find((target) => target.hostId === aInstallation)
  ctx.check('B does not reach A: A is listed on B with a reason', !!aOnB && aOnB.reason !== null, JSON.stringify(fromBView.targets))
  const introductionsOnB = await localRpc(h.b.host, ownedB.alice.persona, 'hostIntroductionsList')
  ctx.check('B holds no introduction to A, and refuses one', !introductionsOnB.hosts.some((host) => host.installationId === aInstallation) && introductionsOnB.refused.some((host) => host.installationId === aInstallation), JSON.stringify(introductionsOnB))
  const afterReachCheck = new Date().toISOString()

  ctx.step('2. a Git project both hosts can clone; turn 1 on A edits a tracked file')
  serveProjectTo(h.a.host, project.origin)
  serveProjectTo(h.b.host, project.origin)
  const clone = (name: string) => {
    const path = project.clone(name)
    git(path, 'remote', 'set-url', 'origin', PROJECT_URL)
    git(path, 'config', `url.${project.origin}.insteadOf`, PROJECT_URL)
    return path
  }
  const cloneA = clone('host-a')
  writeFileSync(join(cloneA, 'other.txt'), 'other initial\n')
  git(cloneA, 'add', 'other.txt')
  git(cloneA, 'commit', '-m', 'Add other.txt')
  git(cloneA, 'push', 'origin', 'HEAD:main')
  const s1 = await startedSession(h, cloneA, 's1', '__MOCK_WRITE_FILE__ turn one')
  const turnOneNote = fileText(join(s1.cwd, 'note.txt'))
  ctx.check('turn 1 changed the tracked note.txt on A', turnOneNote?.includes('turn one') === true, turnOneNote ?? 'missing')
  const s1AfterTurn1 = await ctx.until(() => infoOn(h.a.owner, s1.sessionId), (info) => !!info?.head, 15_000)
  ctx.check('A committed turn 1 to its session repository', !!s1AfterTurn1?.head, JSON.stringify(s1AfterTurn1?.head))

  ctx.step('3. between turns on A: a tracked change and an untracked file, no turn')
  writeFileSync(join(s1.cwd, 'other.txt'), 'other changed between turns\n')
  writeFileSync(join(s1.cwd, 'untracked.txt'), 'untracked between turns\n')
  const statusA = git(s1.cwd, 'status', '--porcelain')
  ctx.check('git on A sees the change and the new file in the session\'s worktree', /other\.txt/.test(statusA) && /\?\? untracked\.txt/.test(statusA), statusA)

  ctx.step('4. turn 2 runs on A; continue to B is pending; a second client sees it')
  const mobile = await ctx.signIn('alice', 'mobile')
  const second = await ownerOn(ctx, mobile, h.a.host, h.a.hostId, 'alice on A from a second client')
  await second.rpc('watchSession', { sessionId: s1.sessionId })
  const turnTwoFrom = await runningTurn(h, s1.sessionId, s1.cwd, s1.threadId, 'turn two')
  const accepted = await h.a.owner.rpc('sessionContinue', { sessionId: s1.sessionId, targetHostId: bInstallation })
  ctx.check('sessionContinue during a running turn answers pending', accepted.state === 'pending', JSON.stringify(accepted))
  const secondReply = await second.rpc('watchSession', { sessionId: s1.sessionId })
  ctx.check('a second client reads continuation: pending in its watch reply', secondReply.continuation?.state === 'pending', JSON.stringify(secondReply.continuation))
  const pendingEvent = await ctx.until(() => continuationStates(second, s1.sessionId), (states) => states.includes('pending'), 5_000)
  ctx.check('the second client received the session_continuation event: pending', pendingEvent.includes('pending'), JSON.stringify(pendingEvent))
  const stillRunning = sessionEvents(h.a.owner, s1.sessionId).slice(turnTwoFrom).some(isEnd)
  ctx.check('turn 2 was still running when the continuation was accepted', !stillRunning)

  ctx.step('5. turn 2 ends: continuing, then continued; B has the session')
  const states = await ctx.until(() => continuationStates(second, s1.sessionId), (seen) => seen.includes('continued') || seen.includes('failed'), 90_000)
  ctx.check('the second client saw pending, continuing, continued in order',
    JSON.stringify(states.filter((state, index) => state !== states[index - 1])) === JSON.stringify(['pending', 'continuing', 'continued']), JSON.stringify(states))
  const failure = sessionEvents(second, s1.sessionId).flatMap((event) => event.type === 'session_continuation' && event.continuation?.state === 'failed' ? [event.continuation] : [])[0]
  if (failure) ctx.check('the continuation did not fail', false, JSON.stringify(failure))
  ctx.check('the turn ended before the continuation went on', sessionEvents(h.a.owner, s1.sessionId).slice(turnTwoFrom).some(isEnd))
  const aInfo = await infoOn(h.a.owner, s1.sessionId)
  const bInfo = await ctx.until(() => infoOn(h.b.owner, s1.sessionId), (info) => !!info?.head && info.head === aInfo?.head, 30_000)
  ctx.check('B has the same session id', bInfo?.sessionId === s1.sessionId, JSON.stringify(bInfo?.sessionId))
  ctx.check('B\'s head equals the head A pushed', !!aInfo?.head && bInfo?.head === aInfo.head, `A ${aInfo?.head} B ${bInfo?.head}`)
  const bCwd = bInfo?.cwd ?? ''
  ctx.check('B\'s folder is not A\'s', !!bCwd && bCwd !== s1.cwd && bCwd !== cloneA, bCwd)
  ctx.check('B\'s folder has turn 1\'s edit', fileText(join(bCwd, 'note.txt')) === turnOneNote, String(fileText(join(bCwd, 'note.txt'))))
  ctx.check('B\'s folder has the between-turn change', fileText(join(bCwd, 'other.txt')) === 'other changed between turns\n', String(fileText(join(bCwd, 'other.txt'))))
  ctx.check('B\'s folder has the untracked file', fileText(join(bCwd, 'untracked.txt')) === 'untracked between turns\n', String(fileText(join(bCwd, 'untracked.txt'))))
  ctx.check('B imported the provider thread file', !!threadText(h.a.host, s1.threadId) && threadText(h.b.host, s1.threadId) === threadText(h.a.host, s1.threadId))
  // The logger writes a moment after the state event: wait for the entry.
  const pushedSync = (entry: HostLogEntry) => entry.msg === 'session_sync_fetched' && entry.sessionId === s1.sessionId && entry.source === 'push'
  await ctx.until(() => h.b.host.log(), (entries) => entries.some(pushedSync), 5_000)
  const bLog = h.b.host.log().filter((entry) => (entry.ts ?? '') >= afterReachCheck)
  ctx.check('B\'s sync read the pushed copy (log: session_sync_fetched source push)',
    bLog.some(pushedSync), JSON.stringify(bLog.filter((entry) => entry.msg === 'session_sync_fetched')))
  ctx.check('B never dialed A (no remote host link from B to A, no newer-copy report)',
    !bLog.some((entry) => (entry.msg === 'remote_host_phase' && (entry.hostId === h.a.hostId || entry.hostId === aInstallation)) || entry.msg === 'session_newer_copy_report_failed'),
    JSON.stringify(bLog.filter((entry) => entry.msg === 'remote_host_phase' || entry.msg === 'session_newer_copy_report_failed')))
  const continuedLog = await ctx.until(() => h.a.host.log(), (entries) => entries.some((entry) => entry.msg === 'continuation_continued' && entry.sessionId === s1.sessionId), 5_000)
  ctx.check('A logged continuation_continued', continuedLog.some((entry) => entry.msg === 'continuation_continued' && entry.sessionId === s1.sessionId))

  ctx.step('5b. an idle session continues at once and carries the edits made after its last turn (checkpoint)')
  const cloneIdle = clone('host-a-idle')
  const idle = await startedSession(h, cloneIdle, 'idle', '__MOCK_WRITE_FILE__ idle turn')
  writeFileSync(join(idle.cwd, 'note.txt'), 'edited after the last turn\n')
  writeFileSync(join(idle.cwd, 'fresh.txt'), 'new after the last turn\n')
  const idleAccepted = await h.a.owner.rpc('sessionContinue', { sessionId: idle.sessionId, targetHostId: bInstallation })
  ctx.check('sessionContinue on an idle session is accepted', idleAccepted.state === 'pending' || idleAccepted.state === 'continuing', JSON.stringify(idleAccepted))
  const idleDone = await ctx.until(() => watchedState(h.a.owner, idle.sessionId), (state) => state === 'continued' || state === 'failed', 90_000)
  ctx.check('the idle session continued', idleDone === 'continued', String(idleDone))
  const idleOnB = await infoOn(h.b.owner, idle.sessionId)
  ctx.check('B has the edit after the last turn', fileText(join(idleOnB?.cwd ?? '', 'note.txt')) === 'edited after the last turn\n', String(fileText(join(idleOnB?.cwd ?? '', 'note.txt'))))
  ctx.check('B has the new file after the last turn', fileText(join(idleOnB?.cwd ?? '', 'fresh.txt')) === 'new after the last turn\n')

  ctx.step('6. cancel: a prompt after acceptance, and sessionContinueCancel')
  const cloneCancel = clone('host-a-cancel')
  const cancel = await startedSession(h, cloneCancel, 'cancel', 'cancel turn one')
  await second.rpc('watchSession', { sessionId: cancel.sessionId })
  await runningTurn(h, cancel.sessionId, cancel.cwd, cancel.threadId, 'cancel turn two')
  const cancelAccepted = await h.a.owner.rpc('sessionContinue', { sessionId: cancel.sessionId, targetHostId: bInstallation })
  ctx.check('accepted during a running turn: pending', cancelAccepted.state === 'pending')
  await h.a.owner.rpc('prompt', promptContext(cancel.sessionId, cancel.cwd, cancel.threadId), { prompt: 'new instructions', clientPromptId: `${cancel.sessionId}-new`, delivery: 'queue' })
  const clearedByPrompt = await ctx.until(() => continuationStates(second, cancel.sessionId), (seen) => seen.at(-1) === null, 5_000)
  ctx.check('a prompt clears the row: the second client gets a null session_continuation', clearedByPrompt.at(-1) === null, JSON.stringify(clearedByPrompt))
  ctx.check('a fresh watch reply on A has no continuation', await watchedState(second, cancel.sessionId) === null)
  await ctx.until(() => ranOn(h.a.host, 'new instructions') && isSettled(h.a.owner, cancel.sessionId), (done) => done, 30_000)
  ctx.check('the prompt ran on A (the agent got it)', ranOn(h.a.host, 'new instructions'))
  await runningTurn(h, cancel.sessionId, cancel.cwd, cancel.threadId, 'cancel turn four')
  const secondAccept = await h.a.owner.rpc('sessionContinue', { sessionId: cancel.sessionId, targetHostId: bInstallation })
  ctx.check('a new acceptance is pending again', secondAccept.state === 'pending')
  await h.a.owner.rpc('sessionContinueCancel', { sessionId: cancel.sessionId })
  ctx.check('sessionContinueCancel clears the row (watch reply)', await watchedState(second, cancel.sessionId) === null)
  await ctx.until(() => isSettled(h.a.owner, cancel.sessionId), (settled) => settled, 30_000)
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  ctx.check('after the turn ends nothing continues: the row stays clear', await watchedState(second, cancel.sessionId) === null)
  ctx.check('B never got the cancelled session', (await infoOn(h.b.owner, cancel.sessionId))?.head == null)

  ctx.step('7. newer copy: B runs turn 3; a prompt on A with no knownHead syncs from B first')
  await h.b.owner.rpc('watchSession', { sessionId: s1.sessionId })
  const bFrom = sessionEvents(h.b.owner, s1.sessionId).length
  await h.b.owner.rpc('prompt', promptContext(s1.sessionId, bCwd, s1.threadId), { prompt: 'turn three on B', clientPromptId: `${s1.sessionId}-3` })
  await ctx.until(() => sessionEvents(h.b.owner, s1.sessionId).slice(bFrom).some(isEnd), (ended) => ended, 30_000)
  const afterTurn3 = await ctx.until(() => infoOn(h.b.owner, s1.sessionId), (info) => !!info?.head && info.head !== bInfo?.head, 15_000)
  ctx.check('B committed turn 3', !!afterTurn3?.head && afterTurn3.head !== bInfo?.head)
  const aFrom = sessionEvents(h.a.owner, s1.sessionId).length
  const syncedFrom = new Date().toISOString()
  await h.a.owner.rpc('prompt', promptContext(s1.sessionId, s1.cwd, s1.threadId), { prompt: 'turn four on A', clientPromptId: `${s1.sessionId}-4` })
  await ctx.until(() => sessionEvents(h.a.owner, s1.sessionId).slice(aFrom).some(isEnd), (ended) => ended, 60_000)
  const aEvents = sessionEvents(h.a.owner, s1.sessionId).slice(aFrom)
  const syncStep = aEvents.flatMap((event) => event.type === 'status_card' ? event.card.steps.filter((step) => step.id === 'sync') : [])
  ctx.check('A\'s turn ran its sync setup step, and it ended done', syncStep.some((step) => step.status === 'done'), JSON.stringify(syncStep.map((step) => step.status)))
  const pulledFromB = (entry: HostLogEntry) => entry.msg === 'session_sync_fetched' && entry.sessionId === s1.sessionId && entry.source === 'host' && entry.sourceHostId === bInstallation
  await ctx.until(() => h.a.host.log(), (entries) => entries.some(pulledFromB), 5_000)
  const aLog = h.a.host.log().filter((entry) => (entry.ts ?? '') >= syncedFrom)
  ctx.check('A\'s sync pulled from B (log: session_sync_fetched source host B)',
    aLog.some(pulledFromB),
    JSON.stringify(aLog.filter((entry) => entry.msg === 'session_sync_fetched')))
  const aThread = threadText(h.a.host, s1.threadId) ?? ''
  ctx.check('A\'s history has turn 3, before turn 4', aThread.includes('turn three on B') && aThread.indexOf('turn three on B') < aThread.indexOf('turn four on A'), aThread)
  // A's turn 4 commits after it ends: wait for that commit.
  const aAfter = await ctx.until(() => infoOn(h.a.owner, s1.sessionId), (info) => !!info?.head && info.head !== afterTurn3?.head, 15_000)
  ctx.check('A\'s session repository moved past B\'s turn 3 head with turn 4', !!aAfter?.head && aAfter.head !== afterTurn3?.head, `A ${aAfter?.head} B ${afterTurn3?.head}`)

  ctx.step('9. restart: a pending row survives a restart of A and runs when A is idle')
  const cloneRestart = clone('host-a-restart')
  const restartSession = await startedSession(h, cloneRestart, 'restart', '__MOCK_WRITE_FILE__ restart turn one')
  await runningTurn(h, restartSession.sessionId, restartSession.cwd, restartSession.threadId, 'restart turn two')
  const restartAccepted = await h.a.owner.rpc('sessionContinue', { sessionId: restartSession.sessionId, targetHostId: bInstallation })
  ctx.check('accepted during a running turn: pending', restartAccepted.state === 'pending')
  h.a.owner.close()
  second.close()
  const restartedAt = new Date().toISOString()
  const aRestarted = await ctx.restartHost(h.a.host)
  h.a.host = aRestarted
  h.a.owner = await ownerOn(ctx, alice, aRestarted, h.a.hostId, 'alice on restarted A')
  const afterRestart = await watchedState(h.a.owner, restartSession.sessionId)
  ctx.check('after the restart the row is still there (pending, or already moving on)', afterRestart === 'pending' || afterRestart === 'continuing' || afterRestart === 'continued', String(afterRestart))
  const restartDone = await ctx.until(() => watchedState(h.a.owner, restartSession.sessionId), (state) => state === 'continued' || state === 'failed', 90_000)
  ctx.check('the restored row runs when A is idle: continued', restartDone === 'continued', String(restartDone))
  const restartOnA = await infoOn(h.a.owner, restartSession.sessionId)
  const restartOnB = await ctx.until(() => infoOn(h.b.owner, restartSession.sessionId), (info) => !!info?.head && info.head === restartOnA?.head, 15_000)
  ctx.check('B has the restarted session\'s head', !!restartOnB?.head && restartOnB.head === restartOnA?.head, `A ${restartOnA?.head} B ${restartOnB?.head}`)
  const continuedAfterBoot = await ctx.until(() => h.a.host.log(), (entries) => entries.some((entry) => entry.msg === 'continuation_continued' && entry.sessionId === restartSession.sessionId && (entry.ts ?? '') >= restartedAt), 5_000)
  ctx.check('the row from before the restart ran in the new process (A log: continuation_continued after boot)',
    continuedAfterBoot.some((entry) => entry.msg === 'continuation_continued' && entry.sessionId === restartSession.sessionId && (entry.ts ?? '') >= restartedAt))
  const recovered = ranOn(h.a.host, 'Continue where you left off')
  const restartThreadB = threadText(h.b.host, restartSession.threadId) ?? ''
  ctx.check('it ran when A was idle: B\'s thread equals A\'s, with every turn A ran after the restart',
    !!restartThreadB && restartThreadB === threadText(h.a.host, restartSession.threadId) && (!recovered || restartThreadB.includes('Continue where you left off')), `recovered turn on A: ${recovered}`)

  ctx.step('10. the agent calls continue_on_host; the card is answered with the contracts format')
  const cloneTool = clone('host-a-tool')
  const tool = await startedSession(h, cloneTool, 'tool', 'tool turn one')
  const label = bOnA?.label ?? ''
  const toolInput = JSON.stringify({ name: 'continue_on_host', input: { host: label, reason: 'The person moves to host B.' } })
  const toolFrom = sessionEvents(h.a.owner, tool.sessionId).length
  await h.a.owner.rpc('prompt', promptContext(tool.sessionId, tool.cwd, tool.threadId), { prompt: `__MOCK_TOOL__ ${toolInput}`, clientPromptId: `${tool.sessionId}-tool` })
  const card = await ctx.until(() => sessionEvents(h.a.owner, tool.sessionId).slice(toolFrom).find((event) => event.type === 'question_request' && event.kind === 'continue-host'), (event) => !!event, 20_000)
  const ask = card?.type === 'question_request' ? card.continueHost : undefined
  ctx.check('the agent\'s card names B as the chosen host', ask?.chosenHostId === bInstallation, `${label} ${JSON.stringify(card)}`)
  if (card?.type === 'question_request') {
    const answered = await h.a.owner.rpc('respondQuestion', promptContext(tool.sessionId, tool.cwd, tool.threadId), tool.sessionId, card.questionId,
      continueHostAnswers({ status: 'chosen', hostId: bInstallation }))
    ctx.check('the card takes the answer', answered === true)
  }
  const toolStates = await ctx.until(() => continuationStates(h.a.owner, tool.sessionId), (seen) => seen.includes('continued') || seen.includes('failed'), 90_000)
  ctx.check('the tool\'s continuation went pending, then continued', toolStates[0] === 'pending' && toolStates.at(-1) === 'continued', JSON.stringify(toolStates))
  ctx.check('B has the tool\'s session', !!(await infoOn(h.b.owner, tool.sessionId))?.head)

  ctx.step('8. failure: B is offline; the continuation fails and the session stays on A')
  const cloneFail = clone('host-a-fail')
  const fail = await startedSession(h, cloneFail, 'fail', 'fail turn one')
  h.b.owner.close()
  await h.b.host.stop()
  const failAccepted = await h.a.owner.rpc('sessionContinue', { sessionId: fail.sessionId, targetHostId: bInstallation }).then(
    (continuation) => ({ continuation, error: null }), (error: Error) => ({ continuation: null, error: error.message }))
  ctx.check('the request to an offline target is taken', !!failAccepted.continuation, JSON.stringify(failAccepted))
  const failed = await ctx.until(() => h.a.owner.rpc('watchSession', { sessionId: fail.sessionId }).then((reply) => reply.continuation ?? null), (row) => row?.state === 'failed' || row?.state === 'continued', 90_000)
  ctx.check('the continuation failed with a reason', failed?.state === 'failed' && !!failed.reason, JSON.stringify(failed))
  const failFrom = sessionEvents(h.a.owner, fail.sessionId).length
  await h.a.owner.rpc('prompt', promptContext(fail.sessionId, fail.cwd, fail.threadId), { prompt: 'after the failure', clientPromptId: `${fail.sessionId}-after` })
  await ctx.until(() => sessionEvents(h.a.owner, fail.sessionId).slice(failFrom).some(isEnd), (ended) => ended, 30_000)
  const runsOnA = sessionEvents(h.a.owner, fail.sessionId).slice(failFrom)
  ctx.check('the session still runs on A after the failure', runsOnA.some(isRunning) && runsOnA.some((event) => event.type === 'status_change' && event.status !== 'failed' && isEnd(event)), JSON.stringify(runsOnA.filter((event) => event.type === 'status_change')))
})
