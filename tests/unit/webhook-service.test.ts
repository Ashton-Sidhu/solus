import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test'
import { HostPolicies, type WorkPolicy } from '@solus/contracts/host-policies'
import type { PolicyDocument } from '@solus/contracts/policy'
import { DatabaseSync } from './helpers/bun-sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebhookCreateInput, WebhookWithUrl } from '@solus/contracts/webhooks'
import type { HostAddress, HostAddressSource } from '@solus/contracts/host-addresses'
import { resetTestDatabase } from './helpers/test-db'

mock.module('node:sqlite', () => ({ DatabaseSync }))

// docs/plans/webhooks.md §2.2, §3.7, §5, docs/webhooks.md: the token is a
// credential, so a list never gives it; a webhook has a URL at each host address
// its owner chooses, and each URL follows the host's state; a secret goes to the
// secret store, never to a table; and verification is required, with the
// organization policy deciding the opt-out.

let dataDir: string
let serviceModule: typeof import('@solus/server/execution/webhooks/webhook-service')
let secrets: typeof import('@solus/server/data/webhooks/webhook-secrets')
let actorModule: typeof import('@solus/server/admission/actor')
let turnOrganization: typeof import('@solus/server/execution/sessions/turn-organization')
const previousDataDir = process.env.SOLUS_DATA_DIR

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'solus-webhook-service-'))
  process.env.SOLUS_DATA_DIR = dataDir
  serviceModule = await import('@solus/server/execution/webhooks/webhook-service')
  secrets = await import('@solus/server/data/webhooks/webhook-secrets')
  actorModule = await import('@solus/server/admission/actor')
  turnOrganization = await import('@solus/server/execution/sessions/turn-organization')
})

afterEach(async () => {
  await resetTestDatabase()
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(dataDir, `solus.db${suffix}`), { force: true })
})

afterAll(() => {
  rmSync(dataDir, { recursive: true, force: true })
  if (previousDataDir === undefined) delete process.env.SOLUS_DATA_DIR
  else process.env.SOLUS_DATA_DIR = previousDataDir
})

const github: WebhookCreateInput = {
  name: 'GitHub',
  verification: {
    scheme: 'hmac', algorithm: 'sha256', signedText: '{{body}}', secret: 'gh-secret',
    signature: { source: { kind: 'header', name: 'x-hub-signature-256' }, format: { encoding: 'hex', prefix: 'sha256=' } },
  },
  actions: [{ id: 'a1', type: 'send_to_session', sessionId: 's1', enabled: true, filters: [], template: 'Hi {{body.x}}' }],
}

/** An organization's host rule and its policy's unverified-webhook rule (plans/030 §6.9). */
interface Policy { allowsPersonalHosts: boolean; allowsUnverifiedWebhooks?: boolean }
const OPEN: Policy = { allowsPersonalHosts: true }

/** The real `WorkPolicy` of an organization whose policy says only the unverified rule. */
function workPolicyOf(organizationId: string, policy: Policy): WorkPolicy {
  if (organizationId === 'local') return HostPolicies.none.forWork('local')
  const document: PolicyDocument = { schemaVersion: 1, organization: { name: organizationId }, sessions: { limits: { webhooks: { allowUnverified: policy.allowsUnverifiedWebhooks === true } } } }
  return new HostPolicies({ mdm: null, hostOwnerOrganizationId: null, organizations: { [organizationId]: { state: 'ready', policy: { kind: 'organization', organizationId, document }, hostPolicy: null } } }).forWork(organizationId)
}

/** A service whose save check is the real one of `turn-organization.ts`, over these policies and machine kind. */
const CUSTOM: HostAddress = { source: 'custom', reach: 'internet', origin: 'https://me.example.dev' }
const LOCALHOST: HostAddress = { source: 'localhost', reach: 'local', origin: 'http://localhost:4000' }

/** What the host has: the Solus Cloud forwarder when `cloud`, and these other addresses. */
interface HostState { cloud: boolean; origin?: string; addresses?: HostAddress[] }

function urlAt(webhook: WebhookWithUrl | null | undefined, source: HostAddressSource): string | null | undefined {
  return webhook?.urls.find((url) => url.source === source)?.url
}

function service(state: HostState, overrides: Partial<import('@solus/server/execution/webhooks/webhook-service').WebhookServiceDeps> = {}, policies: { [organizationId: string]: Policy } = {}, kind: 'personal' | 'cloud' = 'personal') {
  return serviceModule.createWebhookService({
    addresses: {
      list: async () => state.addresses ?? [],
      cloudForwarder: () => state.cloud ? { hostId: 'host-1', origin: state.origin ?? 'https://app.example.test' } : null,
    },
    isPausedByAdmin: () => false,
    organizationRefusal: (organizationId, work) => {
      const policy = policies[organizationId] ?? OPEN
      const hostRules = organizationId === 'local' ? null : { allowsCloudHosts: true, allowsPersonalHosts: policy.allowsPersonalHosts }
      return turnOrganization.unattendedOrganizationRefusal(hostRules, workPolicyOf(organizationId, policy), work.unverified, kind)?.message ?? null
    },
    ...overrides,
  })
}

const creator = () => actorModule.attributionOf(actorModule.HOST_ACTOR)

describe('webhook service', () => {
  test('create gives a URL at each address with the token; a list and a plain read never do', async () => {
    const webhooks = service({ cloud: false, addresses: [CUSTOM, LOCALHOST] })
    const created = await webhooks.create(github, creator(), 'local')
    const token = secrets.readWebhookSecrets(created.id)!.token
    expect(urlAt(created, 'custom')).toBe(`https://me.example.dev/hooks/${created.id}/${token}`)
    expect(urlAt(created, 'localhost')).toBe(`http://localhost:4000/hooks/${created.id}/${token}`)
    // An address the host does not have is listed, with no URL, so the owner can see and add it.
    expect(urlAt(created, 'solus')).toBeNull()
    const [listed] = await webhooks.list()
    expect(JSON.stringify(listed)).not.toContain(token)
    expect(listed.reach).toBe('internet')
    expect(JSON.stringify(await webhooks.read(created.id))).not.toContain(token)
    expect(urlAt(await webhooks.readWithUrl(created.id), 'custom')).toContain(token)
    // The secret is in the secret store, never in the record.
    expect(JSON.stringify(listed)).not.toContain('gh-secret')
    expect(Buffer.from(secrets.readWebhookSecrets(created.id)!.secret!, 'base64').toString()).toBe('gh-secret')
  })

  test('a new webhook takes every address, and its reach follows what the host has now', async () => {
    const state: HostState = { cloud: true, addresses: [CUSTOM, LOCALHOST] }
    const webhooks = service(state)
    const created = await webhooks.create(github, creator(), 'local')
    expect(created.addresses).toEqual(['solus', 'tailscale-funnel', 'custom', 'tailscale-serve', 'tailnet', 'lan', 'localhost'])
    const token = secrets.readWebhookSecrets(created.id)!.token
    // The Cloud URL is on the Solus Cloud origin the host is registered with, with the token in the query only:
    // the forwarder's logs record the path and redact the query.
    const cloudUrl = urlAt(created, 'solus')!
    expect(cloudUrl).toBe(`https://app.example.test/hooks/host-1/${created.id}?t=${token}`)
    expect(new URL(cloudUrl).pathname).not.toContain(token)
    expect(new URL(cloudUrl).searchParams.get('t')).toBe(token)
    state.cloud = false
    state.addresses = [LOCALHOST]
    expect((await webhooks.read(created.id))?.reach).toBe('local')
    state.addresses = []
    const none = await webhooks.readWithUrl(created.id)
    expect(none?.reach).toBe('none')
    expect(none?.urls.every((url) => url.url === null)).toBe(true)
  })

  test('the owner chooses the addresses: one that is not chosen gives no reach, and the list keeps reach order', async () => {
    const webhooks = service({ cloud: false, addresses: [CUSTOM, LOCALHOST] })
    const created = await webhooks.create({ ...github, addresses: ['localhost'] }, creator(), 'local')
    expect(created.reach).toBe('local')
    const updated = await webhooks.update(created.id, { addresses: ['localhost', 'custom', 'localhost'] })
    expect(updated?.addresses).toEqual(['custom', 'localhost'])
    expect(updated?.reach).toBe('internet')
    expect((await webhooks.update(created.id, { addresses: [] }))?.reach).toBe('none')
  })

  test('a different Solus Cloud origin gives a different Cloud URL, and a copied one is marked as changed', async () => {
    const state: HostState = { cloud: true, origin: 'https://cloud-a.example.test/' }
    const webhooks = service(state)
    const created = await webhooks.create(github, creator(), 'local')
    const token = secrets.readWebhookSecrets(created.id)!.token
    expect(urlAt(created, 'solus')).toBe(`https://cloud-a.example.test/hooks/host-1/${created.id}?t=${token}`)
    await webhooks.update(created.id, { copiedUrl: urlAt(created, 'solus')! })
    state.origin = 'https://cloud-b.example.test'
    expect(urlAt(await webhooks.readWithUrl(created.id), 'solus')).toBe(`https://cloud-b.example.test/hooks/host-1/${created.id}?t=${token}`)
    expect((await webhooks.read(created.id))?.urlChanged).toBe(true)
  })

  test('a Cloud URL copied in an earlier form is marked as changed', async () => {
    const { createHash } = await import('node:crypto')
    const store = await import('@solus/server/data/webhooks/webhook-store')
    const webhooks = service({ cloud: true })
    const created = await webhooks.create(github, creator(), 'local')
    const token = secrets.readWebhookSecrets(created.id)!.token
    // What the owner copied in an earlier form: another hostname, with the token in the path.
    const record = (await store.loadWebhook(created.id))!
    record.copiedUrlHash = createHash('sha256').update(`https://forwarder.example.test/host-1/${created.id}/${token}`).digest('hex')
    await store.saveWebhook(record)
    expect((await webhooks.read(created.id))?.urlChanged).toBe(true)
    // Copying the new form clears the mark.
    await webhooks.update(created.id, { copiedUrl: urlAt(created, 'solus')! })
    expect((await webhooks.read(created.id))?.urlChanged).toBe(false)
  })

  test('the copied URL is marked when it stops working: the host loses it or the owner removes its address; Rotate stops the old token', async () => {
    const state: HostState = { cloud: true, addresses: [CUSTOM] }
    const webhooks = service(state)
    const created = await webhooks.create(github, creator(), 'local')
    // Copying another of its URLs is fine: the mark is about the one the sender has.
    await webhooks.update(created.id, { copiedUrl: urlAt(created, 'custom')! })
    expect((await webhooks.read(created.id))?.urlChanged).toBe(false)
    state.cloud = false
    expect((await webhooks.read(created.id))?.urlChanged).toBe(false)
    await webhooks.update(created.id, { addresses: ['solus'] })
    expect((await webhooks.read(created.id))?.urlChanged).toBe(true)
    // A URL at an address the webhook does not take is not recorded as copied.
    await webhooks.update(created.id, { copiedUrl: urlAt(created, 'custom')! })
    expect((await webhooks.read(created.id))?.urlChanged).toBe(true)
    const rotated = await webhooks.rotate(created.id)
    expect(urlAt(rotated, 'custom')).not.toBe(urlAt(created, 'custom'))
    expect(urlAt(rotated, 'custom')).toContain(secrets.readWebhookSecrets(created.id)!.token)
  })

  test('verification is required: a secret scheme needs its secret, and an organization needs the policy for the opt-out', async () => {
    const webhooks = service({ cloud: false })
    const { secret: _secret, ...withoutSecret } = github.verification
    await expect(webhooks.create({ ...github, verification: withoutSecret }, creator(), 'local')).rejects.toThrow('needs a secret')
    const none = { ...github, verification: { scheme: 'none' as const, reason: 'The sender accepts only a URL, no header.' } }
    await expect(webhooks.create(none, creator(), 'org-1')).rejects.toThrow('does not allow unverified webhooks')
    expect((await webhooks.create(none, creator(), 'local')).verification).toEqual(none.verification)
    const allowed = service({ cloud: false }, {}, { 'org-1': { ...OPEN, allowsUnverifiedWebhooks: true } })
    expect((await allowed.create(none, creator(), 'org-1')).organizationId).toBe('org-1')
  })

  test('a save is refused when the organization does not let its work start on a personal computer (plan §2.7)', async () => {
    const closed = { 'org-1': { ...OPEN, allowsPersonalHosts: false } }
    const laptop = service({ cloud: false }, {}, closed, 'personal')
    await expect(laptop.create(github, creator(), 'org-1')).rejects.toThrow('does not allow its work to start on a personal computer')
    // Local work and the organization's cloud machines are not affected. A standalone
    // server that a person runs is a personal machine too, so the rule holds there.
    expect((await laptop.create(github, creator(), 'local')).organizationId).toBe('local')
    expect((await service({ cloud: false }, {}, closed, 'cloud').create(github, creator(), 'org-1')).organizationId).toBe('org-1')
  })

  test('an update that would start refused work is refused before anything is written; a paused webhook may be saved', async () => {
    const policies: { [organizationId: string]: Policy } = { 'org-1': { ...OPEN, allowsUnverifiedWebhooks: true } }
    const webhooks = service({ cloud: false }, {}, policies)
    const none = { scheme: 'none' as const, reason: 'The sender accepts only a URL, no header.' }
    const created = await webhooks.create({ ...github, verification: none }, creator(), 'org-1')
    policies['org-1'] = { ...OPEN, allowsUnverifiedWebhooks: false }
    await expect(webhooks.update(created.id, { name: 'Renamed' })).rejects.toThrow('does not allow unverified webhooks')
    expect((await webhooks.read(created.id))?.name).toBe('GitHub')
    // The owner can still pause it, and fix it with a scheme.
    expect((await webhooks.update(created.id, { enabled: false }))?.enabled).toBe(false)
    expect((await webhooks.update(created.id, { enabled: true, verification: github.verification }))?.verification.scheme).toBe('hmac')
  })

  test('an update without a secret keeps it for the same scheme, and a secretRef works once for its session', async () => {
    const refs = new Map([['ref-1', { value: 'from-card', sessionId: 'session-a' }]])
    const webhooks = service({ cloud: false }, {
      takeSecretRef: (ref, sessionId) => {
        const entry = refs.get(ref)
        if (!entry || entry.sessionId !== sessionId) return null
        refs.delete(ref)
        return entry.value
      },
    })
    const created = await webhooks.create(github, creator(), 'local')
    const { secret: _secret, ...signatureOnly } = github.verification
    await webhooks.update(created.id, { verification: signatureOnly })
    expect(Buffer.from(secrets.readWebhookSecrets(created.id)!.secret!, 'base64').toString()).toBe('gh-secret')
    await expect(webhooks.update(created.id, { verification: { ...signatureOnly, secretRef: 'ref-1' } }, 'session-b')).rejects.toThrow('secretRef is not valid')
    await webhooks.update(created.id, { verification: { ...signatureOnly, secretRef: 'ref-1' } }, 'session-a')
    expect(Buffer.from(secrets.readWebhookSecrets(created.id)!.secret!, 'base64').toString()).toBe('from-card')
    await expect(webhooks.update(created.id, { verification: { ...signatureOnly, secretRef: 'ref-1' } }, 'session-a')).rejects.toThrow('secretRef is not valid')
  })

  test('a base64 secret is decoded before it is saved; a Standard Webhooks secret decodes its whsec_ prefix', async () => {
    const webhooks = service({ cloud: false })
    const base64 = await webhooks.create({ ...github, verification: { ...github.verification, secret: Buffer.from([1, 2, 3]).toString('base64'), secretEncoding: 'base64' } }, creator(), 'local')
    expect(secrets.readWebhookSecrets(base64.id)!.secret).toBe(Buffer.from([1, 2, 3]).toString('base64'))
    const standard = await webhooks.create({ ...github, verification: { scheme: 'standard_webhooks', secret: `whsec_${Buffer.from('key').toString('base64')}` } }, creator(), 'local')
    expect(Buffer.from(secrets.readWebhookSecrets(standard.id)!.secret!, 'base64').toString()).toBe('key')
  })

  test('delete removes the record, its deliveries, and its secrets', async () => {
    const webhooks = service({ cloud: false })
    const created = await webhooks.create(github, creator(), 'local')
    expect(await webhooks.delete(created.id)).toBe(true)
    expect(await webhooks.read(created.id)).toBeNull()
    expect(secrets.readWebhookSecrets(created.id)).toBeNull()
  })
})
