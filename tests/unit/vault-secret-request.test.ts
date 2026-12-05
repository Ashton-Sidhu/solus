import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NormalizedEvent } from '@solus/contracts/types'
import type { AgentToolContext } from '@solus/server/execution/agents/tools/agent-tool'
import type { SecretAppTarget } from '@solus/server/execution/sessions/secret-requests'
import { DatabaseSync } from './helpers/bun-sqlite'
import { memorySecretStore } from './integrations/memory-secrets'

mock.module('node:sqlite', () => ({ DatabaseSync }))

/**
 * request_secret with the vault (docs/plans/password-vault.md §6, §7.2): the
 * machine owner picks an item on the card, saves a typed value, or lets agents
 * take one item with no card. Nobody else's session reaches the vault, and the
 * agent never picks the item for an app.
 */

let dataDir: string
let db: typeof import('@solus/server/db')
let vaults: typeof import('@solus/server/vault/vault')
let requests: typeof import('@solus/server/execution/sessions/secret-requests')
let scope: typeof import('@solus/server/connection-credentials/acting-scope')
let identity: typeof import('@solus/server/execution/seats/acting-identity')
let hostUser: typeof import('@solus/server/host/host-user')
const previousDataDir = process.env.SOLUS_DATA_DIR

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-vault-secret-request-'))
  process.env.SOLUS_DATA_DIR = dataDir
  db = await import('@solus/server/db')
  vaults = await import('@solus/server/vault/vault')
  requests = await import('@solus/server/execution/sessions/secret-requests')
  scope = await import('@solus/server/connection-credentials/acting-scope')
  identity = await import('@solus/server/execution/seats/acting-identity')
  hostUser = await import('@solus/server/host/host-user')
})

afterEach(() => {
  vaults.useVault(null)
  db.closeDb()
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(dataDir, `solus.db${suffix}`), { force: true })
})

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

function context(sessionId: string, events: NormalizedEvent[]): AgentToolContext {
  return { provider: 'claude-code', cwd: '/tmp', sessionId: () => sessionId, abortSignal: new AbortController().signal, parentToolUseId: () => undefined, emit: (event) => { events.push(event) } }
}

async function vaultWith(items: { name: string; value: string; alwaysAllowAgents?: boolean }[]) {
  const secrets = memorySecretStore()
  const shared = new vaults.Vault({ secrets: () => secrets })
  vaults.useVault(shared)
  const made = []
  for (const item of items) made.push(await shared.save({ name: item.name, fields: [{ name: 'credential', value: item.value }], alwaysAllowAgents: item.alwaysAllowAgents }))
  return { vault: shared, items: made }
}

/** As the machine owner's session runs its tools. */
function asOwner<T>(fn: () => T): T {
  return scope.withActingScope({ identity: identity.HOST_IDENTITY, personKey: hostUser.hostUserKey() }, fn)
}

/** As a member's session: another person on this host. */
function asMember<T>(fn: () => T): T {
  return scope.withActingScope({ identity: identity.HOST_IDENTITY, personKey: 'acct_bob' }, fn)
}

async function nextCard(events: NormalizedEvent[]) {
  for (let tries = 0; tries < 20 && !events.some((event) => event.type === 'question_request'); tries += 1) await Promise.resolve()
  const card = events.find((event) => event.type === 'question_request')
  if (!card || card.type !== 'question_request') throw new Error('no card')
  return card
}

describe('the owner\'s session', () => {
  test('an item set to "Always allow agents" is given with no card, as a one-use ref', async () => {
    // WHY: automations and webhook sessions have nobody to answer a card.
    await vaultWith([{ name: 'Stripe', value: 'sk_live', alwaysAllowAgents: true }])
    const events: NormalizedEvent[] = []
    const outcome = await asOwner(() => requests.requestSecrets(context('s1', events), [{ name: 'Stripe key', reason: 'To charge.', item: 'stripe' }]))
    expect(events).toEqual([])
    if (!('secrets' in outcome)) throw new Error('cancelled')
    const [secret] = outcome.secrets
    expect(secret).toMatchObject({ name: 'Stripe key', status: 'saved', item: 'Stripe' })
    expect(JSON.stringify(outcome)).not.toContain('sk_live')
    expect(requests.takeSecretRef('secretRef' in secret ? secret.secretRef : '', 's1')).toBe('sk_live')
  })

  test('a mixed card asks only for what the vault did not give, and the person may pick an item', async () => {
    const { items } = await vaultWith([{ name: 'Stripe', value: 'sk_live', alwaysAllowAgents: true }, { name: 'Slack', value: 'xoxb' }])
    const events: NormalizedEvent[] = []
    const pending = asOwner(() => requests.requestSecrets(context('s2', events), [
      { name: 'Stripe key', reason: 'To charge.', item: 'Stripe' },
      { name: 'Slack token', reason: 'To post.', item: 'Slack' },
    ]))
    const card = await nextCard(events)
    expect(card.questions.map((question) => [question.header, question.secretItem, question.secretVault])).toEqual([['Slack token', 'Slack', true]])
    expect(requests.answerSecretRequest('s2', card.questionId, [{ itemId: items[1].id }], true)).toBe(true)
    const outcome = await pending
    if (!('secrets' in outcome)) throw new Error('cancelled')
    expect(outcome.secrets.map((secret) => [secret.name, secret.status, 'item' in secret ? secret.item : null])).toEqual([['Stripe key', 'saved', 'Stripe'], ['Slack token', 'saved', 'Slack']])
    const slack = outcome.secrets[1]
    expect(requests.takeSecretRef('secretRef' in slack ? slack.secretRef : '', 's2')).toBe('xoxb')
  })

  test('"Save to vault" keeps a typed value as an item, and the agent still gets it', async () => {
    const { vault } = await vaultWith([])
    const events: NormalizedEvent[] = []
    const pending = asOwner(() => requests.requestSecrets(context('s3', events), [{ name: 'OpenAI key', reason: 'To call the API.' }]))
    const card = await nextCard(events)
    expect(requests.answerSecretRequest('s3', card.questionId, [{ value: 'sk-typed', saveAs: { name: 'OpenAI', alwaysAllowAgents: false } }], true)).toBe(true)
    const outcome = await pending
    if (!('secrets' in outcome)) throw new Error('cancelled')
    expect(outcome.secrets[0]).toMatchObject({ status: 'saved', item: 'OpenAI' })
    const saved = await vault.itemNamed('OpenAI')
    expect(saved?.source).toBe('request')
    expect(await vault.value(saved!.id)).toBe('sk-typed')
  })

  test('an app secret is bound to the item the person picks, never to a value the agent sees', async () => {
    const { items } = await vaultWith([{ name: 'Stripe', value: 'sk_live', alwaysAllowAgents: true }])
    const bound: Parameters<SecretAppTarget['bind']>[0][] = []
    const app: SecretAppTarget = { appId: 'app1', appName: 'Billing', secret: 'STRIPE_KEY', bind: async (binding) => { bound.push(binding) } }
    const events: NormalizedEvent[] = []
    // "Always allow agents" does not apply: the agent never picks an app's item.
    const pending = asOwner(() => requests.requestSecrets(context('s4', events), [{ name: 'Stripe key', reason: 'For the app.', item: 'Stripe', delivery: 'app', app }]))
    const card = await nextCard(events)
    expect(card.questions[0].secretApp).toEqual({ appId: 'app1', appName: 'Billing', secret: 'STRIPE_KEY' })
    requests.answerSecretRequest('s4', card.questionId, [{ itemId: items[0].id }], true)
    const outcome = await pending
    if (!('secrets' in outcome)) throw new Error('cancelled')
    expect(outcome.secrets[0]).toEqual({ name: 'Stripe key', status: 'bound', item: 'Stripe' })
    expect(bound).toEqual([{ item: items[0].id, field: 'credential' }])
  })
})

describe('anyone else', () => {
  test('a member\'s session sees no vault: no item is given, and an answer that names one is refused', async () => {
    const { items } = await vaultWith([{ name: 'Stripe', value: 'sk_live', alwaysAllowAgents: true }])
    const events: NormalizedEvent[] = []
    const pending = asMember(() => requests.requestSecrets(context('s5', events), [{ name: 'Stripe key', reason: 'To charge.', item: 'Stripe' }]))
    const card = await nextCard(events)
    expect(card.questions[0].secretVault).toBeUndefined()
    expect(requests.answerSecretRequest('s5', card.questionId, [{ itemId: items[0].id }], true)).toBe(false)
    expect(requests.answerSecretRequest('s5', card.questionId, ['typed'], true)).toBe(true)
    const outcome = await pending
    if (!('secrets' in outcome)) throw new Error('cancelled')
    expect(outcome.secrets[0]).not.toHaveProperty('item')
  })

  test('a person who is not the machine owner cannot answer the owner\'s card with an item', async () => {
    const { items } = await vaultWith([{ name: 'Slack', value: 'xoxb' }])
    const events: NormalizedEvent[] = []
    const pending = asOwner(() => requests.requestSecrets(context('s6', events), [{ name: 'Slack token', reason: 'To post.' }]))
    const card = await nextCard(events)
    expect(requests.answerSecretRequest('s6', card.questionId, [{ itemId: items[0].id }], false)).toBe(false)
    expect(requests.answerSecretRequest('s6', card.questionId, [{ value: 'x', saveAs: { name: 'Mine', alwaysAllowAgents: true } }], false)).toBe(false)
    requests.declineSecretRequests('s6')
    await pending
  })
})
