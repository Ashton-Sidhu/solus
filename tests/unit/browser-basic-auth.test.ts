import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import type { BrowserBasicAuthAnswer, BrowserBasicAuthChallenge } from '@solus/contracts/browser-types'
import { playwrightLogsProtocol } from '@solus/server/browser/basic-auth'
import { BrowserFrameChannel } from '@solus/server/browser/browser-frame-channel'
import { registerPlaywrightBrowserHost } from '@solus/server/browser/playwright-host'
import { ActingIdentities, useActingIdentities } from '@solus/server/execution/seats/acting-identity'
import { dataDir } from '@solus/server/platform/paths'
import { flushLogs, logFilePath } from '@solus/server/logger'
import { ClientEventRegistry } from '@solus/server/transport/events/client-event-registry'
import { HostEventPublisher } from '@solus/server/transport/events/host-event-publisher'
import { registerBrowserHandlers } from '@solus/server/transport/handlers/browser-handlers'
import { SolusServer, type CallerCtx } from '@solus/server/transport/server'

const browser = await chromium.launch({ headless: true }).catch(() => null)
await browser?.close()

const frames = new BrowserFrameChannel()
const transport = new SolusServer()
const events = new HostEventPublisher(new ClientEventRegistry())
const pageEvents: string[] = []
events.observe((event) => {
  if (event.type === 'browser.pageChanged') pageEvents.push(JSON.stringify(event))
})
const registry = registerBrowserHandlers(transport, { events, frames })
const owner: CallerCtx = {
  clientId: 'viewer',
  principal: {
    kind: 'owner', via: 'grant', userId: 'fixture-owner', deviceId: 'viewer',
    expiresAt: Date.now() + 120_000, deviceLabel: 'Fixture',
  },
}
const other: CallerCtx = {
  clientId: 'other',
  principal: {
    kind: 'org-member', userId: 'fixture-other', organizationId: 'fixture-org', organizationRole: 'member',
    teamIds: [], hostKind: 'cloud', displayName: 'Other', deviceId: 'other',
    expiresAt: Date.now() + 120_000, deviceLabel: 'Other',
  },
}
const correctHeader = 'Basic ' + Buffer.from('fixture-user:fixture-password').toString('base64')
const headers: Array<string | null> = []
let server: ReturnType<typeof Bun.serve> | undefined
let stopHost: (() => Promise<void>) | null = null
let unwatchFrames: (() => void) | undefined
let pageId: string
let origin: string

beforeAll(async () => {
  if (!browser) return
  useActingIdentities(new ActingIdentities({
    memberToken: async () => null,
    fetchLogin: async () => 'member',
    memberHome: dataDir,
    gitHelper: () => null,
    now: Date.now,
  }))
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname === '/public') return new Response('Public')
      const authorization = request.headers.get('authorization')
      headers.push(authorization)
      return authorization === correctHeader
        ? new Response('Signed in')
        : new Response('Sign-in required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Fixture"' } })
    },
  })
  origin = server.url.origin
  stopHost = await registerPlaywrightBrowserHost(async () => undefined)
  const page = await transport.handle('browserOpen', [{ target: { kind: 'url', url: origin } }], owner)
  pageId = page.browserPageId
})

afterAll(async () => {
  useActingIdentities(null)
  unwatchFrames?.()
  if (pageId) await registry.close(pageId, { force: true })
  await stopHost?.()
  await server?.stop(true)
})

async function challenge(after?: string): Promise<BrowserBasicAuthChallenge> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const active = registry.get(pageId)?.basicAuthChallenge
    if (active && active.id !== after) return active
    await Bun.sleep(20)
  }
  throw new Error('The browser never offered a sign-in prompt.')
}

function answer({ id, origin }: BrowserBasicAuthChallenge, credentials: BrowserBasicAuthAnswer['credentials'], ctx = owner) {
  return transport.handle('browserAnswerBasicAuth', [pageId, { id, origin, credentials }], ctx)
}

async function readBody(expected: string): Promise<void> {
  const result = await registry.interact(pageId, {
    kind: 'waitFor', expression: `document.body?.textContent === ${JSON.stringify(expected)}`, timeoutMs: 2000,
  })
  expect(result.ok).toBe(true)
}

test('raw Playwright diagnostics disable the credential prompt', () => {
  expect(playwrightLogsProtocol('pw:api,pw:browser')).toBe(false)
  expect(playwrightLogsProtocol('pw:protocol')).toBe(true)
  expect(playwrightLogsProtocol('pw:*, -pw:protocol')).toBe(true)
  expect(playwrightLogsProtocol('pw:*, -pw:protocol,-pw:*channel')).toBe(false)
})

test.skipIf(!browser)('sign-in is scoped to the live origin and challenge, retries, expires and dismisses', async () => {
  let sawFrame = false
  unwatchFrames = frames.register('viewer', (header) => { if (header.browserPageId === pageId) sawFrame = true })
  await transport.handle('browserSubscribeFrames', [pageId], owner)
  const first = await challenge()
  expect(first).toMatchObject({ origin, realm: 'Fixture' })
  expect(headers).toEqual([null])
  const credentials = { username: 'fixture-user', password: 'fixture-password' }
  expect(sawFrame).toBe(false)
  await expect(answer(first, credentials, other)).rejects.toThrow('only they can use it')
  expect(await answer({ ...first, origin: 'https://other.example' }, credentials)).toBe(false)
  expect(await answer(first, { ...credentials, password: 'wrong' })).toBe(true)

  const retry = await challenge(first.id)
  expect(await answer(first, credentials)).toBe(false)
  expect(await answer(retry, null)).toBe(true)
  await readBody('Sign-in required')
  expect(registry.get(pageId)?.basicAuthChallenge).toBeFalsy()
  expect(headers).not.toContain(correctHeader)
  for (let attempt = 0; attempt < 50 && !sawFrame; attempt++) await Bun.sleep(20)
  expect(sawFrame).toBe(true)

  await registry.navigate(pageId, { kind: 'reload' })
  const expiring = await challenge()
  const clock = spyOn(Date, 'now').mockReturnValue(expiring.expiresAt)
  try {
    expect(await answer(expiring, credentials)).toBe(false)
  } finally {
    clock.mockRestore()
  }
  await readBody('Sign-in required')
  expect(registry.get(pageId)?.basicAuthChallenge).toBeFalsy()

  await registry.navigate(pageId, { kind: 'reload' })
  const leaving = await challenge()
  await registry.navigate(pageId, { kind: 'goto', url: origin + '/public' })
  await readBody('Public')
  expect(await answer(leaving, credentials)).toBe(false)

  await registry.navigate(pageId, { kind: 'goto', url: origin })
  const closing = await challenge()
  await transport.handle('browserClose', [pageId, true], owner)
  expect(await answer(closing, credentials)).toBe(false)

  pageId = (await transport.handle('browserOpen', [{ target: { kind: 'url', url: origin } }], owner)).browserPageId
  await transport.handle('browserSubscribeFrames', [pageId], owner)
  const final = await challenge()
  expect(await answer(final, credentials)).toBe(true)
  await readBody('Signed in')
  expect(headers.filter((header) => header === correctHeader)).toHaveLength(1)
  expect(pageEvents.some((event) => event.includes(final.id))).toBe(true)
  flushLogs()
  const logs = readFileSync(logFilePath(), 'utf8')
  expect(logs).toContain('browserAnswerBasicAuth')
  for (const output of [JSON.stringify(registry.get(pageId)), pageEvents.join(''), logs]) {
    expect(output).not.toContain('fixture-user')
    expect(output).not.toContain('fixture-password')
    expect(output).not.toContain(correctHeader)
  }
})
