import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { DatabaseSync } from './helpers/bun-sqlite'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HostEventSubscriber } from '@solus/client-core/host-event-subscriber'
import type { HostApi } from '@solus/client-core/host-api'
import type { HeadlessPromptRequest, HeadlessSessionRequest, IpcContext, NormalizedEvent, PromptImageRef, SessionMeta } from '@solus/contracts/types'
import type { ExchangeUpdate } from '@solus/contracts/session-exchange'
import type { AttachmentUploadRequest } from '@solus/contracts/rpc'
import type { Codebase } from '@solus/contracts/codebases'
import type { RemoteHost } from '@solus/server/execution/orchestration/remote-hosts'
import type { OrchestratedRuntime } from '@solus/server/execution/orchestration/session-orchestrator'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// WHY: an agent on one host works with a session it started on another the
// way it works with a local one (docs/plans/session-exchanges-on-session-host.md). Its files
// must reach that host's attachment store, where the session there can read
// them, and the reply it hears must come from the turn that answers its own
// message — not from whatever that session was doing when the message came.

let SessionOrchestrator: typeof import('@solus/server/execution/orchestration/session-orchestrator')['SessionOrchestrator']
let writeAttachmentUpload: typeof import('@solus/server/transport/handlers/attachment-handlers')['writeAttachmentUpload']
let resolvePromptImages: typeof import('@solus/server/execution/agents/prompt-image-refs')['resolvePromptImages']

const ONE_PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
let root = ''
const previousDataDir = process.env.SOLUS_DATA_DIR

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'solus-remote-messages-'))
  process.env.SOLUS_DATA_DIR = join(root, 'host-a')
  ;({ SessionOrchestrator } = await import('@solus/server/execution/orchestration/session-orchestrator'))
  ;({ writeAttachmentUpload } = await import('@solus/server/transport/handlers/attachment-handlers'))
  ;({ resolvePromptImages } = await import('@solus/server/execution/agents/prompt-image-refs'))
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

/** Host B: it stores uploads with the real upload code, in its own store, and
 *  says where an exchange stands with `settle`, as its session role does. */
function hostB() {
  const store = join(root, 'host-b-attachments')
  const events = new HostEventSubscriber()
  const started: HeadlessSessionRequest[] = []
  const prompted: HeadlessPromptRequest[] = []
  const treeReads: string[] = []
  const api = {
    attachUpload: (ctx: IpcContext, request: AttachmentUploadRequest) => writeAttachmentUpload(ctx, request, { attachmentsDir: store }),
    createHeadlessSession: async (request: HeadlessSessionRequest) => { started.push(request); return { sessionId: request.sessionId!, agentSessionId: 'thread' } },
    promptHeadlessSession: async (request: HeadlessPromptRequest) => { prompted.push(request); return { disposition: 'started' as const } },
    readSessionExchanges: async () => [],
    sessionTree: async (sessionId: string) => { treeReads.push(sessionId); return { nodes: [] } },
  }
  const host: RemoteHost = {
    hostId: 'host-b', installationId: 'install-b', label: 'Host B',
    // SAFETY: the orchestrator calls only the methods above on host B.
    api: api as unknown as HostApi,
    events,
    onReconnected: () => () => {},
    call: (_what, request) => request(),
    httpUrl: () => 'https://host-b.test',
  }
  /** Host B says that the exchange ended with `reply`. */
  const settle = (exchangeId: string, sessionId: string, reply: string) => events.receive({
    type: 'exchange.updated', occurredAt: Date.now(),
    payload: { exchangeId, sessionId, state: 'settled', answers: [], stops: 0, outputs: [], report: { messageId: exchangeId, sessionId, status: 'completed', outputs: [], reply } } satisfies ExchangeUpdate,
  })
  return { host, store, started, prompted, treeReads, settle }
}

/** The orchestrator, and a wait for the work it runs in the background: a
 *  session's startup, and a settled exchange's report. */
function orchestrator() {
  const updates: NormalizedEvent[] = []
  const work: Promise<unknown>[] = []
  const prompted: Array<{ prompt: string; imageAttachmentRefs?: PromptImageRef[] }> = []
  const runtime: OrchestratedRuntime = {
    activeExchangeIdsFor: () => [], queuedExchanges: () => [],
    sessionMeta: (sessionId) => sessionId === 'local-peer' ? { sessionId, provider: 'codex' } as SessionMeta : null,
    createSession: async () => { throw new Error('The session runs on host B') },
    promptSession: async (_id, prompt, _delivery, order) => {
      prompted.push(order.imageAttachmentRefs ? { prompt, imageAttachmentRefs: order.imageAttachmentRefs } : { prompt })
      return { disposition: 'started' }
    },
    stopSession: () => false, respondToPermission: () => false,
    pendingInputEvents: () => [], replaceQueuedPrompt: () => false,
    hasQueuedPrompt: () => false, cancelQueuedPrompt: () => false,
    turnEnding: async () => ({}), taskIdFor: async () => undefined,
    turnOrganization: async (sessionId) => sessionId === 'org-parent' ? 'org-a' : undefined,
    codebase: async (codebaseId) => codebaseId === SHOP.id ? SHOP : null,
    emit: (_id, event) => { updates.push(event) }, invalidatePlanCaches: () => {},
    recordActivity: async () => { throw new Error('No person acted in this test') },
    trackWork: (promise) => { work.push(promise); return promise },
    repliesEnded: () => {},
    delegatedRequestChanged: () => {},
  }
  const orchestration = new SessionOrchestrator(runtime, { findPullRequest: async () => null })
  const settled = async () => {
    await Promise.allSettled(work)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return Object.assign(orchestration, { settled, prompted, updates })
}

const ORDER = { provider: 'codex' as const, modelId: 'model-on-b', reasoningEffort: 'medium' as const, contextWindow: null, cwd: '~/app', taskId: null, codebaseId: null }

/** The codebase of the sender: one root on each host. */
const SHOP: Codebase = {
  id: 'codebase-shop', name: 'shop', updatedAt: 2_000, deletedAt: null,
  roots: [{ installationId: 'install-a', path: '/Users/me/shop', name: '' }, { installationId: 'install-b', path: '/srv/infra', name: 'infra' }],
}

describe('files sent with a message', () => {
  test('go to this host\'s attachment store as a copy taken when the message was sent', async () => {
    // WHY: a session on this host reads the file as it was when it was sent,
    // even after the sender changes it, and its run accepts the image only from
    // the attachment store.
    const source = join(root, 'local-source')
    mkdirSync(source)
    writeFileSync(join(source, 'shot.png'), ONE_PIXEL_PNG)
    writeFileSync(join(source, 'log.txt'), 'first')
    const orchestration = orchestrator()
    await orchestration.send('parent', 'local-peer', { prompt: 'Look.', delivery: 'queue', notify: false, attachments: [join(source, 'shot.png'), join(source, 'log.txt')] })
    writeFileSync(join(source, 'log.txt'), 'changed')

    const { prompt, imageAttachmentRefs } = orchestration.prompted[0]!
    const [, filePath] = /^\[Attached file: (.+)\]\n\nLook\.$/.exec(prompt) ?? []
    expect(readFileSync(filePath!, 'utf8')).toBe('first')
    expect(await resolvePromptImages({ imageAttachmentRefs })).toEqual([
      { mimeType: 'image/png', dataUrl: `data:image/png;base64,${ONE_PIXEL_PNG.toString('base64')}` },
    ])
  })
})

describe('messages to a session on another host', () => {
  test('start_sessions uploads its files to that host and names them by their paths there', async () => {
    const b = hostB()
    const target = b.host
    const source = join(root, 'source')
    rmSync(source, { recursive: true, force: true })
    mkdirSync(source)
    writeFileSync(join(source, 'shot.png'), ONE_PIXEL_PNG)
    writeFileSync(join(source, 'log.txt'), 'log')
    const attachments = [join(source, 'shot.png'), join(source, 'log.txt')]

    const orchestration = orchestrator()
    await orchestration.spawn('parent', { ...ORDER, prompt: 'Read these.', attachments }, 0, undefined, target)
    await orchestration.settled()

    const request = b.started[0]!
    const [, filePath] = /^\[Attached file: (.+)\]\n\nRead these\.$/.exec(request.prompt) ?? []
    expect(filePath!.startsWith(b.store)).toBe(true)
    // Host B's run reads the image only from its own store: this proves it can.
    expect(await resolvePromptImages({ imageAttachmentRefs: request.imageAttachmentRefs }, b.store)).toEqual([
      { mimeType: 'image/png', dataUrl: `data:image/png;base64,${ONE_PIXEL_PNG.toString('base64')}` },
    ])
  })

  test('start_sessions names the exchange and its sender, and the session of this host that starts it', async () => {
    // WHY: host B keeps the exchange from here, so it must know its id and its
    // sender. It shows the session's starter to its own people, never trusts it.
    const b = hostB()
    const orchestration = orchestrator()
    const child = await orchestration.spawn('parent', { ...ORDER, prompt: 'Work there.' }, 0, undefined, b.host)
    await orchestration.settled()

    expect(b.started[0]).toMatchObject({
      sessionId: child.sessionId,
      exchange: { exchangeId: child.exchangeId, sender: 'parent' },
      startedBy: { kind: 'session', sessionId: 'parent' },
    })
  })

  test('a session that a child starts on host B is one of the child\'s outputs, as a local one is', async () => {
    // WHY: the parent's report lists the sessions its child started. A child
    // that starts its helper on another host must not hide it from the parent.
    const b = hostB()
    const orchestration = orchestrator()
    const asked = await orchestration.send('grandparent', 'local-peer', { prompt: 'Split the work.', delivery: 'queue', notify: true })
    const helper = await orchestration.spawn('local-peer', { ...ORDER, prompt: 'Write the tests.' }, 0, undefined, b.host)
    await orchestration.settled()

    expect(orchestration.readExchange('grandparent', asked.exchangeId)?.outputs).toEqual([{ kind: 'session', sessionId: helper.sessionId, title: 'Write the tests.' }])
  })

  test('start_sessions sends the record of the sender\'s codebase, so host B can find the folders of the child', async () => {
    // WHY: docs/plans/codebases.md §6. Host B has no copy of a codebase that a
    // person made on host A. Without the record, the child there has only its
    // working directory and does not know the other folders of the work.
    const b = hostB()
    const target = b.host
    const orchestration = orchestrator()

    await orchestration.spawn('parent', { ...ORDER, prompt: 'Change the infrastructure.', codebaseId: SHOP.id }, 0, undefined, target)
    await orchestration.spawn('parent', { ...ORDER, prompt: 'No codebase.' }, 0, undefined, target)
    await orchestration.settled()

    expect(b.started.map((request) => request.codebase)).toEqual([SHOP, undefined])
  })

  test('start_sessions names the parent\'s organization, so host B admits the child as a prompt in it', async () => {
    // WHY: on a host attached for organization work a new root without an
    // organization is refused, and a Local parent's child must not become organization work.
    const b = hostB()
    const orchestration = orchestrator()
    await orchestration.spawn('org-parent', { ...ORDER, prompt: 'Org work.' }, 0, undefined, b.host)
    await orchestration.spawn('parent', { ...ORDER, prompt: 'Local work.' }, 0, undefined, b.host)
    await orchestration.settled()
    expect(b.started.map((request) => [request.prompt, request.organizationId])).toEqual([['Org work.', 'org-a'], ['Local work.', undefined]])
  })

  test('send_session names the exchange by the id of its prompt, and hears the result of that exchange only', async () => {
    // WHY: host B decides which turn answers a message. The sender's host must
    // not take the result of the first message for the result of the second.
    const b = hostB()
    const target = b.host
    const orchestration = orchestrator()
    const child = await orchestration.spawn('parent', { ...ORDER, prompt: 'Start.' }, 0, undefined, target)
    await orchestration.settled()
    const sent = await orchestration.send('parent', child.sessionId, { prompt: 'More work.', delivery: 'queue', notify: true }, target)
    expect(b.prompted[0]).toMatchObject({ sessionId: child.sessionId, prompt: 'More work.', delivery: 'queue', promptId: sent.exchangeId, sender: 'parent' })

    b.settle(child.exchangeId, child.sessionId, 'Old work done.')
    await orchestration.settled()
    expect(orchestration.readExchange('parent', sent.exchangeId)?.state).not.toBe('settled')

    b.settle(sent.exchangeId, child.sessionId, 'More work done.')
    await orchestration.settled()
    expect(orchestration.readExchange('parent', sent.exchangeId)).toMatchObject({ state: 'settled', report: { reply: 'More work done.' } })
  })

  test('send_session reaches only a session this sender started on that host', async () => {
    const b = hostB()
    const target = b.host
    await expect(orchestrator().send('parent', 'someone-elses', { prompt: 'Hi.', delivery: 'queue', notify: true }, target))
      .rejects.toThrow('was not started on Host B by this session')
    expect(b.prompted).toEqual([])
  })
})

describe('the tree of a session started on another host', () => {
  test('keeps a copy of an independent session under its sender, as it does a delegated one', async () => {
    // WHY: an independent session is still its sender's child. The sender's
    // host lists it under the sender only from the copy it keeps.
    const b = hostB()
    const target = b.host
    const orchestration = orchestrator()
    const delegated = await orchestration.spawn('parent', { ...ORDER, prompt: 'Delegated part.' }, 0, undefined, target)
    const independent = await orchestration.spawn('parent', { ...ORDER, prompt: 'Independent part.', independent: true }, 0, undefined, target)
    await orchestration.settled()
    expect(b.treeReads).toContain(delegated.sessionId)
    expect(b.treeReads).toContain(independent.sessionId)
  })
})

describe('work an outside app starts on another host (plans/035 §0.6)', () => {
  test('names no session there, reports to nobody, and only that app reads or messages it', async () => {
    // WHY: the app has no session here. Host B records the person who started the
    // work, as this host does for an app's work here. The result waits in the
    // app's exchange, keyed by its grant: another app or a session cannot read it.
    const APP_A = 'client:grant-a'
    const b = hostB()
    const orchestration = orchestrator()
    const child = await orchestration.spawn(APP_A, { ...ORDER, prompt: 'Run the suite.' }, 0, undefined, b.host)
    await orchestration.settled()
    expect(b.started[0]?.startedBy).toBeUndefined()
    expect(b.started[0]?.organizationId).toBeUndefined()

    expect(b.started[0]?.exchange).toEqual({ exchangeId: child.exchangeId, sender: APP_A })
    b.settle(child.exchangeId, child.sessionId, 'Suite passes.')
    await orchestration.settled()

    expect(orchestration.readExchange(APP_A, child.exchangeId)?.report?.reply).toBe('Suite passes.')
    expect(orchestration.readExchange('client:grant-b', child.exchangeId)).toBeUndefined()
    expect(orchestration.readExchange('parent', child.exchangeId)).toBeUndefined()
    expect(orchestration.remoteHostOf(APP_A, child.sessionId)).toBe('Host B')
    expect(orchestration.remoteHostOf('client:grant-b', child.sessionId)).toBeUndefined()

    // Only the app that started it reaches it there again.
    await expect(orchestration.send('client:grant-b', child.sessionId, { prompt: 'Hi.', delivery: 'queue', notify: false }, b.host))
      .rejects.toThrow('was not started on Host B')
    const sent = await orchestration.send(APP_A, child.sessionId, { prompt: 'Once more.', delivery: 'queue', notify: false }, b.host)
    expect(b.prompted.map((request) => request.prompt)).toEqual(['Once more.'])
    expect(orchestration.readExchange(APP_A, sent.exchangeId)?.targetSessionId).toBe(child.sessionId)
  })
})
