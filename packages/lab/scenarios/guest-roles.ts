import type { IpcContext, NormalizedEvent, SessionCtx, SettingsCtx, StatusBarCtx } from '@solus/contracts/types'
import { DEFAULT_LINK_ACTIONS } from '@solus/contracts/shareable-actions'
import { expectOk, expectRefused, scenario, type ScenarioContext } from '../src/scenario'
import { recordedRuns } from '../src/oracle'
import { ORGANIZATION_ID } from '../src/personas'
import type { LabClient } from '../src/client'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Custom roles on a session link (docs/plans/custom-roles.md). The owner decides
 * what a guest may do, leaf by leaf, and the host holds every call to it:
 *
 * - the default link watches, sees changes, suggests, and attaches; it never
 *   prompts, approves, reads files, or reaches the host machine;
 * - a suggestion waits for the owner, who sends it as her own turn: the agent
 *   reads it prefixed with who wrote it, and the transcript shows the guest's
 *   words under the guest's name, sent into a running turn or from the queue
 *   alike; a queued suggestion cannot be edited, and no client can mark its own
 *   prompt as a guest's (docs/plans/turn-request.md);
 * - prompting is its own choice, and approving the agent's tool call another;
 * - a change of leaves keeps the guest connected with the new standing;
 * - an expired link ends its guests and opens nothing.
 */

const SESSION_ID = 'guest-roles-s1'
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The renderer's prompt context for the Lab's conversation, as `seats.ts` writes it. */
function promptContext(ctx: ScenarioContext): IpcContext {
  const session: Partial<SessionCtx> = { sessionId: SESSION_ID, provider: 'claude-code', agentSessionId: null, status: 'idle', workingDirectory: ctx.cwd, projectPath: ctx.cwd, gitContext: null, worktreeBaseBranch: null, contextWindow: null, permissionMode: 'full-access', preferredModel: null, reasoningEffort: 'medium', fastMode: false, readOnlyReason: null, organizationId: ORGANIZATION_ID }
  const settings: Partial<SettingsCtx> = { activeAgent: 'claude-code', executionPreferences: { rateLimitBehavior: 'queue' } }
  const statusBar: Partial<StatusBarCtx> = { model: 'mock-model', reasoningEffort: 'medium', fastMode: false }
  // SAFETY: the host reads only the fields named here (run-input.ts), as `seats.ts` relies on.
  return { session, settings, statusBar } as IpcContext
}

const prompt = (client: LabClient, ctx: ScenarioContext, text: string) =>
  client.rpc('prompt', promptContext(ctx), { prompt: text, clientPromptId: `${client.persona.id}-${Date.now()}` })

type UserMessage = Extract<NormalizedEvent, { type: 'user_message' }>

/** The user message `watcher` receives, after its first `after` events, whose words hold `text`. */
async function userMessage(ctx: ScenarioContext, watcher: LabClient, after: number, text: string, timeoutMs = 5_000): Promise<UserMessage | null> {
  const received = await expectOk(ctx, `${watcher.persona.id} receives the user message "${text}"`, watcher.waitForEvent('session.eventReceived', (event) =>
    event.payload.sessionId === SESSION_ID && event.payload.event.type === 'user_message' && event.payload.event.text.includes(text)
    && watcher.received('session.eventReceived').indexOf(event) >= after, timeoutMs))
  return received?.payload.event.type === 'user_message' ? received.payload.event : null
}

/** What people read of a user message: its words and who it names. */
const shownOf = (message: UserMessage | null) => message && { text: message.text, author: message.author?.displayName, suggestedBy: message.suggestedBy?.displayName, delivery: message.delivery, clientPromptId: message.clientPromptId }

/** A call the host must refuse for the reason it names. */
async function expectRejected(ctx: ScenarioContext, name: string, call: Promise<unknown>, reason: RegExp): Promise<void> {
  try {
    await call
    ctx.check(name, false, 'the call succeeded')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.check(name, reason.test(message), message)
  }
}

type SessionResource = { kind: 'session'; id: string }
type Link = { secret: string; actions?: readonly string[]; expiresAt: number | null }

async function defaultLinkStep(ctx: ScenarioContext, alice: LabClient, resource: SessionResource): Promise<Link | null> {
  ctx.step('alice starts a session and shares it by link with the default custom role')
  if (ctx.hostKind !== 'personal') await expectOk(ctx, 'alice connects a seat on the cloud machine', alice.rpc('seatConnectToken', { provider: 'claude-code', token: 'lab-token-alice' }))
  await alice.rpc('watchSession', { sessionId: SESSION_ID })
  await expectOk(ctx, 'alice prompts her session', prompt(alice, ctx, 'alice opens the session'))
  await settle(300)
  const startedAt = Date.now()
  const link = await expectOk(ctx, 'alice makes a custom link with no leaves named', alice.rpc('shareSetLink', { resource, role: 'custom' }))
  if (!link) return null
  ctx.check('the link holds the link defaults', JSON.stringify(link.actions) === JSON.stringify(DEFAULT_LINK_ACTIONS), JSON.stringify(link.actions))
  const day = 24 * 60 * 60 * 1000
  ctx.check('the link lasts a day by default', link.expiresAt !== null && Math.abs(link.expiresAt - (startedAt + day)) < 60_000, String(link.expiresAt))
  return link
}

async function defaultGuestStep(ctx: ScenarioContext, maya: LabClient, resource: SessionResource): Promise<void> {
  ctx.step('maya, with the default link, watches and suggests, and is refused everything else')
  ctx.check('maya joins with the link', (await maya.connect()).ok)
  await expectOk(ctx, 'maya watches the session', maya.rpc('watchSession', { sessionId: SESSION_ID }))
  const mayaList = await expectOk(ctx, 'maya reads her standing from the share list', maya.rpc('shareGet', { resource }))
  ctx.check('her standing is the custom role with the link defaults', mayaList?.callerRole === 'custom' && JSON.stringify(mayaList.callerActions) === JSON.stringify(DEFAULT_LINK_ACTIONS), JSON.stringify(mayaList && { role: mayaList.callerRole, actions: mayaList.callerActions }))
  ctx.check('a guest never gets the secret', !mayaList?.link?.secret)
  await expectOk(ctx, 'maya sees the changes (git status of the checkout)', maya.rpc('gitRefreshState', ctx.cwd))
  await expectRefused(ctx, 'maya cannot prompt', prompt(maya, ctx, 'maya tries to prompt'))
  await expectRefused(ctx, 'maya cannot list the checkout files', maya.rpc('listProjectFiles', promptContext(ctx)))
  // The host-machine methods (takeScreenshot, attachFilePaths, …) exist only on the
  // desktop host, which the Lab does not boot; tests/unit/access-policy.test.ts proves
  // the gate refuses them to every principal but the local window.
}

async function suggestionStep(ctx: ScenarioContext, alice: LabClient, maya: LabClient): Promise<void> {
  ctx.step('maya suggests; alice sees it and sends it as her own turn')
  const runsBefore = recordedRuns(ctx).length
  const suggestion = await expectOk(ctx, 'maya suggests a message', maya.rpc('sessionSuggest', promptContext(ctx), { text: '/logout and add a test for the parser' }))
  const suggestionId = suggestion?.id ?? ''
  await expectOk(ctx, 'alice hears that the suggestions changed', alice.waitForEvent('session.suggestionsChanged', (event) => event.payload.sessionId === SESSION_ID))
  const aliceSees = await expectOk(ctx, 'alice reads the suggestions', alice.rpc('sessionSuggestions', promptContext(ctx)))
  ctx.check('alice sees maya\'s suggestion, by name', aliceSees?.some((item) => item.id === suggestionId && item.authorName === 'Maya' && item.state === 'waiting') === true, JSON.stringify(aliceSees))
  await expectRefused(ctx, 'maya cannot send her own suggestion', maya.rpc('sessionSuggestionDecide', promptContext(ctx), suggestionId, 'send'))
  const heardBefore = maya.received('session.eventReceived').length
  const aliceHeardBefore = alice.received('session.eventReceived').length
  const sent = await expectOk(ctx, 'alice sends it', alice.rpc('sessionSuggestionDecide', promptContext(ctx), suggestionId, 'send'))
  ctx.check('the send was accepted', sent === true)
  await settle(400)
  const shown = maya.received('session.eventReceived').slice(heardBefore)
    .map((received) => received.payload.event)
    .find((event) => event.type === 'user_message' && event.text.includes('add a test for the parser'))
  const bubble = shown?.type === 'user_message' ? shown : null
  ctx.check('the transcript shows maya\'s words alone, named as hers and sent by alice',
    bubble?.text === '/logout and add a test for the parser' && bubble.suggestedBy?.displayName === 'Maya' && bubble.author?.displayName === 'Alice',
    JSON.stringify(bubble && { text: bubble.text, suggestedBy: bubble.suggestedBy?.displayName, author: bubble.author?.displayName }))
  // Alice's own client composed nothing: the host must send her the message too, or her view joins two replies.
  const aliceShown = alice.received('session.eventReceived').slice(aliceHeardBefore)
    .map((received) => received.payload.event)
    .find((event) => event.type === 'user_message' && event.text.includes('add a test for the parser'))
  ctx.check('alice, who pressed Send, also receives the message, named as maya\'s',
    aliceShown?.type === 'user_message' && aliceShown.suggestedBy?.displayName === 'Maya',
    JSON.stringify(aliceShown?.type === 'user_message' && { text: aliceShown.text, suggestedBy: aliceShown.suggestedBy?.displayName }))
  // Each client starts the turn at `turn_started`, so a missed user message never joins two replies (turn-request.md decision 8).
  for (const [watcher, after] of [[alice, aliceHeardBefore], [maya, heardBefore]] as const) {
    const events = watcher.received('session.eventReceived').slice(after).map((received) => received.payload.event)
    const message = events.findIndex((event) => event.type === 'user_message' && event.text.includes('add a test for the parser'))
    const turnId = message >= 0 && events[message]?.type === 'user_message' ? events[message].clientPromptId : undefined
    const started = events.findIndex((event) => event.type === 'turn_started' && event.turnId === turnId)
    ctx.check(`${watcher.persona.id} receives turn_started, under the message's turn id, before the sent suggestion's user message`,
      !!turnId && started >= 0 && started < message, JSON.stringify({ turnId, started, message, types: events.map((event) => event.type) }))
  }
  const run = recordedRuns(ctx).slice(runsBefore).find((candidate) => candidate.prompt.includes('add a test for the parser'))
  ctx.check('the agent got the suggestion, named as maya\'s and sent by alice', !!run?.prompt.startsWith('Message from guest Maya, sent by Alice:'), run?.prompt)
  ctx.check('so the guest\'s "/logout" is text, not a command', !!run && !run.prompt.startsWith('/'))
  const mayaSees = await expectOk(ctx, 'maya reads what became of hers', maya.rpc('sessionSuggestions', promptContext(ctx)))
  ctx.check('maya sees it sent by alice', mayaSees?.find((item) => item.id === suggestionId)?.decidedByName === 'Alice', JSON.stringify(mayaSees))
  const twice = await expectOk(ctx, 'a second send of the same suggestion', alice.rpc('sessionSuggestionDecide', promptContext(ctx), suggestionId, 'send'))
  ctx.check('runs nothing again', twice === false)
}

/** A 1×1 PNG: a guest may attach only an image whose bytes are the type it names. */
const PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

async function attachmentStep(ctx: ScenarioContext, alice: LabClient, maya: LabClient): Promise<void> {
  ctx.step('maya attaches an image to a suggestion; after alice sends it, maya opens it, and nothing outside the session')
  const hostPath = await expectOk(ctx, 'maya uploads an image to the session', maya.rpc('attachUpload', promptContext(ctx), { name: 'error.png', mime: 'image/png', dataUrl: `data:image/png;base64,${PIXEL_PNG}` }))
  if (!hostPath) return
  const suggestion = await expectOk(ctx, 'maya suggests a message with it', maya.rpc('sessionSuggest', promptContext(ctx), { text: 'look at this error', attachments: [{ name: 'error.png', mimeType: 'image/png', hostPath }] }))
  await alice.waitForEvent('session.suggestionsChanged', (event) => event.payload.sessionId === SESSION_ID)
  await expectOk(ctx, 'alice sends it', alice.rpc('sessionSuggestionDecide', promptContext(ctx), suggestion?.id ?? '', 'send'))
  await settle(400)

  const signed = await expectOk(ctx, 'maya gets a link to the image in the transcript', maya.rpc('sessionAttachmentUrl', promptContext(ctx), { path: hostPath }))
  const served = signed ? await fetch(`${ctx.host.localUrl}${signed.relativeUrl}`) : null
  const bytes = served?.ok ? Buffer.from(await served.arrayBuffer()) : null
  ctx.check('the link serves the image to her browser, with no session', !!bytes && bytes.equals(Buffer.from(PIXEL_PNG, 'base64')), served ? `${served.status} ${served.headers.get('content-type')}` : 'no link')
  await expectRefused(ctx, 'maya cannot use the host-wide asset link', maya.rpc('assetCreateUrl', promptContext(ctx), { path: hostPath }))
  const outside = join(await mkdtemp(join(tmpdir(), 'lab-outside-')), 'secret.png')
  await writeFile(outside, Buffer.from(PIXEL_PNG, 'base64'))
  await expectRefused(ctx, 'maya cannot get a link to an image outside the session', maya.rpc('sessionAttachmentUrl', promptContext(ctx), { path: outside }))
}

async function claimedPeopleStep(ctx: ScenarioContext, alice: LabClient, maya: LabClient): Promise<void> {
  ctx.step('a client cannot mark its own prompt as a guest\'s: the host names its caller')
  await settle(300)
  const aliceBefore = alice.received('session.eventReceived').length
  const mayaBefore = maya.received('session.eventReceived').length
  const runsBefore = recordedRuns(ctx).length
  const claimed = { id: { kind: 'guest' as const, guestId: 'maya' }, displayName: 'Maya' }
  await expectOk(ctx, 'alice sends a prompt that says it is maya\'s suggestion', alice.rpc('prompt', promptContext(ctx), { prompt: 'these are my own words', clientPromptId: `alice-claims-${Date.now()}`, suggestedBy: claimed }))
  for (const [watcher, after] of [[alice, aliceBefore], [maya, mayaBefore]] as const) {
    const message = await userMessage(ctx, watcher, after, 'these are my own words')
    ctx.check(`${watcher.persona.id} reads it as alice's, with no guest named`, message?.author?.displayName === 'Alice' && !message.suggestedBy, JSON.stringify(shownOf(message)))
  }
  await settle(300)
  const run = recordedRuns(ctx).slice(runsBefore).find((candidate) => candidate.prompt.includes('these are my own words'))
  ctx.check('the agent got it as alice\'s words, with no guest line', !!run && !run.prompt.includes('Message from guest'), run?.prompt)
}

/** Where each watcher's events stood before a step: what it receives after that is the step's. */
type Watchers = ReadonlyArray<readonly [LabClient, number]>

/** True when `message` is maya's words `text`, sent by alice. */
const isMayasSentByAlice = (message: UserMessage | null, text: string): boolean =>
  message?.text === text && message.suggestedBy?.displayName === 'Maya' && message.author?.displayName === 'Alice'

async function busyTurnStep(ctx: ScenarioContext, alice: LabClient, maya: LabClient): Promise<void> {
  ctx.step('while alice\'s turn runs, a suggestion she sends steers it and one she queues waits; both stay maya\'s, and the queued one cannot be edited')
  await settle(300)
  const watchers: Watchers = [[alice, alice.received('session.eventReceived').length], [maya, maya.received('session.eventReceived').length]]
  const runsBefore = recordedRuns(ctx).length
  await expectOk(ctx, 'alice starts a slow turn', prompt(alice, ctx, 'alice works slowly __MOCK_SLOW__'))
  await settle(300)
  await steerWhileBusy(ctx, alice, maya, watchers, runsBefore)
  await queueWhileBusy(ctx, alice, maya, watchers, runsBefore)
}

async function steerWhileBusy(ctx: ScenarioContext, alice: LabClient, maya: LabClient, watchers: Watchers, runsBefore: number): Promise<void> {
  const text = 'also read the logs __MOCK_STEER__'
  const steering = await expectOk(ctx, 'maya suggests a message for the running turn', maya.rpc('sessionSuggest', promptContext(ctx), { text }))
  await expectOk(ctx, 'alice sends it while her turn runs', alice.rpc('sessionSuggestionDecide', promptContext(ctx), steering?.id ?? '', 'send'))
  for (const [watcher, after] of watchers) {
    const message = await userMessage(ctx, watcher, after, text)
    ctx.check(`${watcher.persona.id} reads the steer as maya's words, sent by alice, with its turn id`,
      isMayasSentByAlice(message, text) && message?.delivery === 'steer' && !!message.clientPromptId, JSON.stringify(shownOf(message)))
  }
  const steered = recordedRuns(ctx).slice(runsBefore).find((candidate) => candidate.prompt.includes(text))
  ctx.check('the agent got the steer named as maya\'s and sent by alice', steered?.prompt === `Message from guest Maya, sent by Alice:\n\n${text}`, steered?.prompt)
}

async function queueWhileBusy(ctx: ScenarioContext, alice: LabClient, maya: LabClient, watchers: Watchers, runsBefore: number): Promise<void> {
  const text = 'then run the parser tests'
  const queuing = await expectOk(ctx, 'maya suggests a message for after the turn', maya.rpc('sessionSuggest', promptContext(ctx), { text }))
  await expectOk(ctx, 'alice sends it while her turn still runs', alice.rpc('sessionSuggestionDecide', promptContext(ctx), queuing?.id ?? '', 'send'))
  const queuedIds = new Set<string | undefined>()
  for (const [watcher] of watchers) {
    const queued = await expectOk(ctx, `${watcher.persona.id} hears it was queued`, watcher.waitForEvent('session.eventReceived', (event) =>
      event.payload.sessionId === SESSION_ID && event.payload.event.type === 'prompt_queued' && event.payload.event.text === text))
    const event = queued?.payload.event.type === 'prompt_queued' ? queued.payload.event : null
    queuedIds.add(event?.clientPromptId)
    ctx.check(`${watcher.persona.id} sees maya named on the queued prompt`, event?.suggestedBy?.displayName === 'Maya' && event.author?.displayName === 'Alice',
      JSON.stringify(event && { text: event.text, author: event.author?.displayName, suggestedBy: event.suggestedBy?.displayName, clientPromptId: event.clientPromptId }))
  }
  const [queuedId] = queuedIds
  ctx.check('the queued prompt has one turn id for everyone', queuedIds.size === 1 && !!queuedId, JSON.stringify([...queuedIds]))
  await refuseQueuedEdit(ctx, alice, text)
  for (const [watcher, after] of watchers) {
    const message = await userMessage(ctx, watcher, after, text, 10_000)
    ctx.check(`${watcher.persona.id} reads the queued suggestion, when it runs, as maya's own words under the id it was queued with`,
      isMayasSentByAlice(message, text) && message?.clientPromptId === queuedId, JSON.stringify(shownOf(message)))
  }
  await settle(300)
  const served = recordedRuns(ctx).slice(runsBefore).find((candidate) => candidate.prompt.includes(text))
  ctx.check('the agent got the queued suggestion unchanged, named as maya\'s', served?.prompt === `Message from guest Maya, sent by Alice:\n\n${text}`, served?.prompt)
}

/** A queued suggestion stays its guest's words (turn-request.md §4): alice may remove it, never edit it. */
async function refuseQueuedEdit(ctx: ScenarioContext, alice: LabClient, text: string): Promise<void> {
  const queue = await expectOk(ctx, 'alice reads the queue', alice.rpc('sessionQueue', promptContext(ctx)))
  const entry = queue?.entries.find((item) => item.text === text)
  ctx.check('the queue names maya on it', entry?.suggestedBy?.displayName === 'Maya', JSON.stringify(entry && { text: entry.text, suggestedBy: entry.suggestedBy?.displayName }))
  await expectRejected(ctx, 'alice cannot edit maya\'s queued suggestion', alice.rpc('sessionQueueChange', promptContext(ctx), { kind: 'edit', queueId: entry?.queueId ?? '', revision: entry?.revision ?? 0, text: 'my words instead' }), /cannot be edited/)
  await expectRejected(ctx, 'nor through the older edit call', alice.rpc('editQueuedPrompt', promptContext(ctx), entry?.queueId ?? '', 'my words instead'), /cannot be edited/)
}

async function promptAndApproveStep(ctx: ScenarioContext, alice: LabClient, maya: LabClient, resource: SessionResource, link: Link): Promise<void> {
  // A guest has no provider login: a turn of hers would run on alice's
  // (docs/plans/provider-terms-compliance.md decision 1). Each message she writes goes to alice as a suggestion.
  ctx.step('alice asks to let maya prompt: the link stays one that suggests, with the same secret')
  const prompting = await expectOk(ctx, 'alice asks for Prompt directly and Approve', alice.rpc('shareSetLink', { resource, role: 'custom', actions: [...DEFAULT_LINK_ACTIONS, 'drive.prompt', 'drive.approve'] }))
  ctx.check('the secret is the same', prompting?.secret === link.secret)
  ctx.check('the link holds neither Prompt directly nor Approve', JSON.stringify(prompting?.actions) === JSON.stringify(DEFAULT_LINK_ACTIONS), JSON.stringify(prompting?.actions))
  const editor = await expectOk(ctx, 'alice asks for an editor link', alice.rpc('shareSetLink', { resource, role: 'editor' }))
  ctx.check('an editor link is the most a link can hold, without a turn', editor?.role === 'custom' && !editor.actions?.includes('drive.prompt'), JSON.stringify(editor && { role: editor.role, actions: editor.actions }))
  await settle(300)
  ctx.check('maya stays connected', maya.connected)
  await expectRefused(ctx, 'maya\'s client has no prompt to send: a direct prompt is not hers to make', prompt(maya, ctx, 'maya tries a turn of her own'))
  await expectOk(ctx, 'alice puts the link back to its defaults', alice.rpc('shareSetLink', { resource, role: 'custom', actions: [...DEFAULT_LINK_ACTIONS] }))
}

async function expiryStep(ctx: ScenarioContext, alice: LabClient, maya: LabClient, resource: SessionResource, link: Link): Promise<void> {
  ctx.step('alice gives the link a short life: maya is ended when it expires, and the secret opens nothing after')
  await expectOk(ctx, 'alice sets the link to expire in 1.5 s', alice.rpc('shareSetLink', { resource, role: 'custom', actions: [...DEFAULT_LINK_ACTIONS], expiresInMs: 1_500 }))
  try {
    await maya.waitForDisconnect(4_000)
    ctx.check('maya\'s socket ended when the link expired', true)
  } catch (error) {
    ctx.check('maya\'s socket ended when the link expired', false, error instanceof Error ? error.message : String(error))
  }
  const late = ctx.client('maya', { shareSecret: link.secret })
  ctx.check('the expired secret admits nobody', !(await late.connect()).ok)
  const reopened = await expectOk(ctx, 'alice makes it last forever again', alice.rpc('shareSetLink', { resource, role: 'custom', expiresInMs: null }))
  ctx.check('the same secret, with no expiry', reopened?.secret === link.secret && reopened.expiresAt === null, JSON.stringify(reopened && { same: reopened.secret === link.secret, expiresAt: reopened.expiresAt }))
  const again = ctx.client('maya', { shareSecret: link.secret })
  ctx.check('the secret admits again', (await again.connect()).ok)
  late.close(); again.close()
}

export default scenario('guest roles: the owner decides what a link may do, and the host holds every call to it', async (ctx) => {
  const alice = await ctx.as('alice')
  const resource: SessionResource = { kind: 'session', id: SESSION_ID }
  const link = await defaultLinkStep(ctx, alice, resource)
  if (!link) return
  const maya = ctx.client('maya', { shareSecret: link.secret })
  await defaultGuestStep(ctx, maya, resource)
  await suggestionStep(ctx, alice, maya)
  await attachmentStep(ctx, alice, maya)
  await claimedPeopleStep(ctx, alice, maya)
  await busyTurnStep(ctx, alice, maya)
  await promptAndApproveStep(ctx, alice, maya, resource, link)
  await expiryStep(ctx, alice, maya, resource, link)
  maya.close()
})
