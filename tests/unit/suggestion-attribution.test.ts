import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from './helpers/bun-sqlite'
import type { IpcContext, PromptOptions } from '@solus/contracts/types'
import type { User, UserId } from '@solus/contracts/user'
import { SessionSuggestions } from '@solus/server/sharing/session-suggestions'
import { registerSuggestionHandlers } from '@solus/server/transport/handlers/suggestion-handlers'
import { SolusServer, type HandlerCtx } from '@solus/server/transport/server'
import { promptWriter } from '@solus/workspace-ui/components/presence/lib/actor-name'
import { localOwnerCtx } from './helpers/handler-ctx'
import { NO_EXCHANGES } from './helpers/session-handler-orchestration'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// docs/plans/turn-request.md decisions 1–4: a sent suggestion is the guest's
// words. The Send starts the turn on the path a typed prompt takes, as the
// person who pressed it, with the guest as `suggestedBy`. The agent must know a
// guest wrote them, so its text names the guest and the sender; people read
// the guest's words alone, under the guest's name, from data on the message.
// Only the Send names a guest: a client's `prompt` cannot.

type Handler = (args: unknown[], ctx: HandlerCtx) => Promise<unknown>

const previousDataDir = process.env.SOLUS_DATA_DIR
let dir: string
let server: SolusServer
const handlers = new Map<string, Handler>()
const submitted: PromptOptions[] = []
const suggestions = () => new SessionSuggestions({ attachmentsDir: dir, onChanged: () => {}, now: () => 5 })
const maya: User = { id: { kind: 'guest', guestId: 'g1' }, displayName: 'Maya' }
const ctx = (): IpcContext => ({ session: { sessionId: 's1', workingDirectory: dir, projectPath: dir }, statusBar: {} }) as IpcContext

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'solus-suggestion-attribution-'))
  process.env.SOLUS_DATA_DIR = dir
  const { registerSessionHandlers } = await import('@solus/server/transport/handlers/session-handlers')
  const { withActor } = await import('./helpers/actors')
  const sessionRuntime = {
    watchers: { watches: new Map(), watchSession: () => ({}) },
    dispatch: {
      admitTurn: async () => {},
      submitPrompt: async (_ctx: IpcContext, options: PromptOptions) => {
        submitted.push(options)
        return { disposition: 'started' }
      },
      retry: async (_ctx: IpcContext, options: PromptOptions) => { submitted.push(options) },
    },
  }
  const { startPromptTurn } = registerSessionHandlers(
    { register: (name: string, handler: Handler) => handlers.set(name, (args, handlerCtx) => handler(args, withActor(handlerCtx))) } as never,
    { sessionRuntime: sessionRuntime as never, ...NO_EXCHANGES, agentIdFromContext: () => 'claude-code' },
  )
  server = new SolusServer()
  store = suggestions()
  registerSuggestionHandlers(server, { suggestions: store, startPromptTurn })
})
let store: SessionSuggestions
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

describe('sending a suggestion', () => {
  test('the agent reads who wrote it; the transcript gets the guest\'s words and who wrote them', async () => {
    const made = await store.suggest('s1', { key: 'guest:g1', name: 'Maya', isGuest: true }, { text: 'test' })
    submitted.length = 0
    expect(await server.handle('sessionSuggestionDecide', [ctx(), made.id, 'send'], localOwnerCtx('owner-desk'))).toBe(true)

    const [sent] = submitted
    expect(sent?.prompt).toMatch(/^Message from guest Maya, sent by .+:\n\ntest$/)
    expect(sent?.displayPrompt).toBe('test')
    expect(sent?.suggestedBy).toEqual(maya)
    // The host gives the turn its id, as it does any turn; the Send sets none of its own.
    expect(sent?.clientPromptId).toBeUndefined()
  })

  test('a client cannot name a guest on its own prompt', async () => {
    // WHY: a person who may prompt must not send their words marked as a guest's.
    submitted.length = 0
    await handlers.get('prompt')!([ctx(), { prompt: 'my own words', suggestedBy: maya }], localOwnerCtx('owner-desk'))
    await handlers.get('retry')!([ctx(), { prompt: 'my own words', suggestedBy: maya }], localOwnerCtx('owner-desk'))
    expect(submitted.map((options) => [options.prompt, options.suggestedBy])).toEqual([['my own words', undefined], ['my own words', undefined]])
  })
})

describe('the name over a prompt', () => {
  const guest: User = { id: { kind: 'guest', guestId: 'g1' }, displayName: 'Abfrombuff Maines' }
  const owner: User = { id: { kind: 'local', localId: 'h1' }, displayName: 'Ashton Sidhu' }
  const ownerSelf: UserId = owner.id

  test('a sent suggestion names its guest, not the person who sent it', () => {
    expect(promptWriter({ author: owner, suggestedBy: guest }, ownerSelf)).toEqual(guest)
    const member: UserId = { kind: 'account', accountId: 'bob' }
    expect(promptWriter({ author: owner, suggestedBy: guest }, member)).toEqual(guest)
  })

  test('the guest reading their own sent suggestion sees it as their own: no label', () => {
    expect(promptWriter({ author: owner, suggestedBy: guest }, guest.id)).toBeNull()
  })

  test('any other prompt names its author as before, and the reader\'s own carries nothing', () => {
    expect(promptWriter({ author: owner }, { kind: 'account', accountId: 'bob' })).toEqual(owner)
    expect(promptWriter({ author: owner }, ownerSelf)).toBeNull()
    expect(promptWriter({ author: guest }, ownerSelf)).toEqual(guest)
  })
})
