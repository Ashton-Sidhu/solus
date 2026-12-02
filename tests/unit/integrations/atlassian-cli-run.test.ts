import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { cliEnvironment, cliHomeFor, prepareCliHome, type CliCredential, type CliEnvironmentOptions, type CliHome, type HostEnvironment } from '@solus/server/integrations/atlassian-cli/cli-home'
import { runCli, type CliAnswer } from '@solus/server/integrations/atlassian-cli/cli-run'

/**
 * One call of the Atlassian CLI and the environment it gets
 * (docs/plans/atlassian-cli-server.md §12.2 and §12.3). The binary is a fake
 * that answers in the shapes of the real `twg` 1.4.8.
 */

const FAKE = join(import.meta.dir, '../../fixtures/fake-atlassian-cli.mjs')
const root = mkdtempSync(join(tmpdir(), 'solus-atlassian-cli-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const OAUTH: CliCredential = { kind: 'oauth', storageKey: 'storage-key' }
const NO_HOST: HostEnvironment = {}
const OPTIONS: CliEnvironmentOptions = { site: null, rovoCommands: false, forLogin: false }

async function homeOf(person: string): Promise<CliHome> {
  const home = cliHomeFor(root, person)
  await prepareCliHome(home)
  return home
}

async function call(mode: string, rest: string[] = [], overrides: { home?: CliHome; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<CliAnswer> {
  const home = overrides.home ?? await homeOf('person-a')
  return runCli({
    binary: process.execPath,
    args: [FAKE, mode, ...rest],
    env: cliEnvironment(home, OAUTH, OPTIONS, NO_HOST),
    cwd: home.root,
    signal: overrides.signal ?? new AbortController().signal,
    timeoutMs: overrides.timeoutMs,
    command: mode,
  })
}

describe('the answer of a call', () => {
  test('a JSON answer is data', async () => {
    expect(await call('data')).toEqual({ kind: 'data', json: { apiVersion: 'v2', command: 'user.get', data: { email: 'ada@example.com' } } })
  })

  test('the CLI\'s own error keeps its code, whatever the exit code', async () => {
    // WHY: the code decides whether the connection needs a new sign-in. The exit code (77) is not the contract.
    expect(await call('auth-required')).toEqual({ kind: 'cli-error', code: 'AUTH_REQUIRED', message: 'authentication required. No valid credentials found.', statusCode: 401 })
  })

  test('a usage error is plain text, and an agent never sees a path on the host', async () => {
    const answer = await call('usage')
    expect(answer.kind).toBe('usage-error')
    if (answer.kind !== 'usage-error') return
    expect(answer.text).toBe('error: unknown command \'nosuch\'')
    expect(answer.text).not.toContain(FAKE)
  })

  test('output that is not JSON is a failure, not data', async () => {
    expect(await call('not-json')).toEqual({ kind: 'failed', reason: 'not-json' })
  })

  test('arguments reach the process as given, with no shell between', async () => {
    // WHY: a shell would expand `$(…)` and split on spaces; the arguments can hold a person's text.
    const args = ['login failures', '$(touch pwned)', '--jql=summary ~ "a b"', '; rm -rf x']
    expect(await call('arguments', args)).toEqual({ kind: 'data', json: args })
  })
})

describe('what stops a call', () => {
  test('a call cannot hang a turn: the time limit ends it and its process is gone', async () => {
    const home = await homeOf('person-hang')
    const pidFile = join(home.tmp, 'pid')
    expect(await call('hang', [pidFile], { home, timeoutMs: 400 })).toEqual({ kind: 'failed', reason: 'timeout' })
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(() => process.kill(pid, 0)).toThrow()
  })

  test('the caller\'s signal stops it', async () => {
    const home = await homeOf('person-stop')
    const controller = new AbortController()
    const pending = call('hang', [join(home.tmp, 'pid')], { home, signal: controller.signal })
    setTimeout(() => controller.abort(), 200)
    expect(await pending).toEqual({ kind: 'failed', reason: 'stopped' })
  })

  test('a signal that was already used starts no process', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await call('data', [], { signal: controller.signal })).toEqual({ kind: 'failed', reason: 'stopped' })
  })

  test('more output than the limit is a failure', async () => {
    expect(await call('too-much')).toEqual({ kind: 'failed', reason: 'output-limit' })
  })

  test('a binary that is not there is a failure, not an exception', async () => {
    const home = await homeOf('person-a')
    const answer = await runCli({
      binary: join(root, 'no-such-binary'), args: [], env: cliEnvironment(home, OAUTH, OPTIONS, NO_HOST), cwd: home.root,
      signal: new AbortController().signal, command: 'none',
    })
    expect(answer).toEqual({ kind: 'failed', reason: 'not-started' })
  })
})

describe('calls of one CLI home', () => {
  test('run one at a time, and another person\'s calls do not wait for them', async () => {
    // WHY: the OAuth refresh token rotates, so two processes of one home must not renew it together.
    const home = await homeOf('person-queue')
    const other = await homeOf('person-other')
    const log = join(home.tmp, 'order')
    const otherLog = join(other.tmp, 'order')
    const startedAt = Date.now()
    await Promise.all([call('slow', [log, 'A'], { home }), call('slow', [log, 'B'], { home }), call('slow', [otherLog, 'C'], { home: other })])
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['start A', 'end A', 'start B', 'end B'])
    expect(readFileSync(otherLog, 'utf8').trim().split('\n')).toEqual(['start C', 'end C'])
    // Three calls of 150 ms in two queues take about 300 ms, not 450.
    expect(Date.now() - startedAt).toBeLessThan(2000)
  })
})

describe('the environment of a call', () => {
  const environmentSchema = z.record(z.string(), z.string())

  async function environmentSeenBy(credential: CliCredential, options: CliEnvironmentOptions, host: HostEnvironment) {
    const home = await homeOf('person-env')
    const answer = await runCli({
      binary: process.execPath, args: [FAKE, 'environment'], env: cliEnvironment(home, credential, options, host), cwd: home.root,
      signal: new AbortController().signal, command: 'environment',
    })
    if (answer.kind !== 'data') throw new Error(`expected data, got ${answer.kind}`)
    return { home, seen: environmentSchema.parse(answer.json) }
  }

  test('the process gets the planned variables and nothing of this process', async () => {
    // WHY: an agent runs commands through this process. A token of the host in its environment would be one command away.
    process.env.SOLUS_TEST_HOST_SECRET = 'do-not-pass'
    const { home, seen } = await environmentSeenBy(OAUTH, OPTIONS, { HTTPS_PROXY: 'http://proxy.example:8080', NODE_EXTRA_CA_CERTS: '/etc/corp-ca.pem' })
    delete process.env.SOLUS_TEST_HOST_SECRET
    expect(seen.SOLUS_TEST_HOST_SECRET).toBeUndefined()
    expect(seen.HOME).toBe(home.root)
    expect(seen.TWG_CONFIG_DIR).toBe(home.config)
    expect(seen.TWG_CACHE_DIR).toBe(home.cache)
    expect(seen.DO_NOT_TRACK).toBe('1')
    expect(seen.TWG_BACKGROUND_UPDATE_CHECK).toBe('0')
    expect(seen.TWG_COMMAND_SURFACE_RESTRICTION).toBe('basic-v1')
    expect(seen.TWG_AUTH_STORAGE_KEY).toBe('storage-key')
    // A company network's proxy and certificates are passed.
    expect(seen.HTTPS_PROXY).toBe('http://proxy.example:8080')
    expect(seen.NODE_EXTRA_CA_CERTS).toBe('/etc/corp-ca.pem')
    // The CLI refuses to sign in with the agent defaults, and they wrap each answer in a summary.
    expect(seen.TWG_AGENT_DEFAULTS).toBeUndefined()
  })

  test('an API token goes in as the CLI\'s user and token, with the site', async () => {
    const { seen } = await environmentSeenBy({ kind: 'apiToken', email: 'ada@example.com', token: 'token-value' }, { ...OPTIONS, site: 'acme.atlassian.net' }, NO_HOST)
    expect(seen.TWG_USER).toBe('ada@example.com')
    expect(seen.TWG_TOKEN).toBe('token-value')
    expect(seen.TWG_SITE).toBe('acme.atlassian.net')
    expect(seen.TWG_AUTH_STORAGE_KEY).toBeUndefined()
  })

  test('Rovo commands are off until the person turns them on', async () => {
    const { seen } = await environmentSeenBy(OAUTH, { ...OPTIONS, rovoCommands: true }, NO_HOST)
    expect(seen.TWG_COMMAND_SURFACE_RESTRICTION).toBe('full-v1')
  })

  test('each person has a home of their own, and its name does not show the person', () => {
    const a = cliHomeFor(root, 'ada@example.com')
    const b = cliHomeFor(root, 'grace@example.com')
    expect(a.root).not.toBe(b.root)
    expect(a.root).not.toContain('ada')
  })
})
