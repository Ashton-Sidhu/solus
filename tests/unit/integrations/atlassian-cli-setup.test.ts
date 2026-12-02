import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AtlassianCliSetup } from '@solus/contracts/atlassian-cli'
import { AtlassianCliSetups, type CliConnectionRecord, type CliConnectionStore } from '@solus/server/integrations/atlassian-cli/atlassian-cli-setup'
import { cliHomeFor } from '@solus/server/integrations/atlassian-cli/cli-home'
import type { PtySession } from '@solus/server/integrations/atlassian-cli/cli-login'
import type { CliAnswer, CliCall } from '@solus/server/integrations/atlassian-cli/cli-run'
import type { PtyStart } from '@solus/server/integrations/atlassian-cli/pty'
import { ATLASSIAN_CLI_RELEASE_URL } from '@solus/server/integrations/atlassian-cli/cli-release'

/**
 * The setup of the Atlassian CLI server on a host (docs/plans/atlassian-cli-server.md
 * §13): what moves each step, what Solus keeps for a person, and the ways out.
 * The CLI is a fake: a screen for the sign-in and an answer for each command.
 */

const root = mkdtempSync(join(tmpdir(), 'solus-atlassian-cli-setup-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const CODE_SCREEN = '  Visit: https://auth.atlassian.com/oauth/activate?user_code=A9F8-7E11\r\n  Code:  A9F8-7E11\r\n◆  Open in browser?\r\n'
const APPROVED_SCREEN = '●   Waiting for authentication in browser...\r\n✓   Authentication successful!\r\n✓   Authenticated as Ada Lovelace (70121:abc)\r\n'
const INDEX = readFileSync(join(import.meta.dir, '../fixtures/atlassian-cli/help-index.jsonl'), 'utf8')

const ACME = { name: 'acme', url: 'https://acme.atlassian.net', cloudId: 'cloud-acme' }
const SUPPORT = { name: 'acme-support', url: 'https://acme-support.atlassian.net', cloudId: 'cloud-support' }

interface FakePty { start: PtyStart; emit(text: string): void; end(exitCode: number | null): void; stopped: boolean }

function setup(name: string, options: { installed?: boolean; sites?: typeof ACME[]; whoami?: CliAnswer; fetch?: (url: string) => Response | null; answer?: (command: string) => CliAnswer | null } = {}) {
  const dataDirectory = join(root, name)
  if (options.installed !== false) {
    mkdirSync(join(dataDirectory, 'atlassian-cli', 'bin', '9.9.9'), { recursive: true })
    writeFileSync(join(dataDirectory, 'atlassian-cli', 'bin', '9.9.9', 'twg'), 'binary')
  }
  const records = new Map<string, CliConnectionRecord>()
  const connections: CliConnectionStore = {
    read: (personKey) => records.get(personKey) ?? null,
    save: (personKey, record) => { records.set(personKey, record) },
    remove: (personKey) => { records.delete(personKey) },
  }
  const published: Array<{ personKey: string; setup: AtlassianCliSetup }> = []
  /** The people whose connection row says that the sign-in was refused. */
  const refused = new Set<string>()
  const ptys: FakePty[] = []
  const calls: CliCall[] = []
  /** Each address the host asked for: the release documents and the downloads. */
  const requested: string[] = []
  let indexReads = 0
  const setups = new AtlassianCliSetups({
    dataDirectory,
    platform: 'darwin',
    arch: 'arm64',
    version: '9.9.9',
    solusVersion: '0.43.1',
    fetch: (input) => {
      requested.push(String(input))
      return Promise.resolve(options.fetch?.(String(input)) ?? new Response('not found', { status: 404 }))
    },
    host: {},
    connections,
    publish: (personKey, record) => published.push({ personKey, setup: record }),
    needsSignIn: (personKey) => refused.has(personKey),
    startPty: (start) => {
      let end: (exitCode: number | null) => void = () => undefined
      const pty: FakePty = { start, emit: (text) => start.onOutput(text), end: (exitCode) => end(exitCode), stopped: false }
      const session: PtySession = {
        ended: new Promise((resolve) => { end = resolve }),
        write: () => undefined,
        stop: () => {
          pty.stopped = true
          end(null)
        },
      }
      ptys.push(pty)
      return session
    },
    run: async (call) => {
      calls.push(call)
      const command = call.command
      const given = options.answer?.(command)
      if (given) return given
      if (command === 'whoami') return options.whoami ?? { kind: 'data', json: { data: { email: 'ada@acme.com', name: 'Ada Lovelace' } } }
      if (command === 'access') return { kind: 'data', json: { data: { sites: options.sites ?? [ACME] } } }
      return { kind: 'data', json: { data: {} } }
    },
    runProcess: async () => {
      indexReads += 1
      return { kind: 'ended', stdout: INDEX, stderr: '', exitCode: 0 }
    },
  })
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
  /** Runs one complete OAuth sign-in of a person. */
  const signInOf = async (personKey: string) => {
    await setups.signIn(personKey)
    const pty = ptys.at(-1)
    if (!pty) throw new Error('no login started')
    pty.emit(CODE_SCREEN)
    pty.emit(APPROVED_SCREEN)
    pty.end(0)
    await settled()
  }
  return { setups, dataDirectory, records, published, ptys, calls, settled, signInOf, refused, requested, indexReads: () => indexReads }
}

describe('the install step', () => {
  test('a sign-in before the install is refused', async () => {
    const { setups } = setup('not-installed', { installed: false })
    expect(setups.read('ada').install).toEqual({ state: 'waiting' })
    expect(setups.signIn('ada')).rejects.toThrow('Install the Atlassian CLI first.')
  })

  test('a binary in place is a done install for each person', () => {
    const { setups } = setup('installed')
    expect(setups.read('ada').install).toEqual({ state: 'done', version: '9.9.9' })
    expect(setups.read('grace').install).toEqual({ state: 'done', version: '9.9.9' })
  })
})

describe('the OAuth sign-in', () => {
  test('the steps move in order, and each of the person\'s clients gets each state', async () => {
    const { setups, published, ptys, records, settled, dataDirectory } = setup('oauth')
    await setups.signIn('ada')
    const pty = ptys[0]
    if (!pty) throw new Error('no login started')
    // The login runs in the person's own CLI home, with the encrypted store on and a key that Solus made.
    expect(pty.start.args).toEqual(['login'])
    expect(pty.start.cwd).toBe(cliHomeFor(dataDirectory, 'ada').root)
    expect(pty.start.env.TWG_SECRET_STORE).toBe('keychain')
    expect(pty.start.env.TWG_AUTH_STORAGE_KEY).toMatch(/^[A-Za-z0-9_-]{43}$/)

    pty.emit(CODE_SCREEN)
    expect(setups.read('ada').signIn).toMatchObject({ state: 'code', userCode: 'A9F8-7E11', verificationUrl: 'https://auth.atlassian.com/oauth/activate?user_code=A9F8-7E11' })
    pty.emit(APPROVED_SCREEN)
    expect(setups.read('ada').signIn).toEqual({ state: 'finishing' })
    pty.end(0)
    await settled()

    expect(setups.read('ada')).toMatchObject({ signIn: { state: 'done', method: 'oauth', account: 'ada@acme.com' }, site: { state: 'done', site: ACME } })
    expect(published.every((entry) => entry.personKey === 'ada')).toBe(true)
    const states = published.map((entry) => `${entry.setup.signIn.state}/${entry.setup.site.state}`)
    expect(states.filter((state, index) => state !== states[index - 1])).toEqual(['waiting/waiting', 'starting/waiting', 'code/waiting', 'finishing/waiting', 'finishing/loading', 'done/done'])
    // Each update has a higher revision, so a client can drop an older copy.
    const revisions = published.map((entry) => entry.setup.revision)
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b))
    expect(new Set(revisions).size).toBe(revisions.length)
    // The key of the encrypted store is kept with the record, and is the one the login ran with.
    expect(records.get('ada')?.credential).toEqual({ kind: 'oauth', storageKey: pty.start.env.TWG_AUTH_STORAGE_KEY ?? '' })
  })

  test('an account with more than one site waits for the person\'s choice', async () => {
    const { setups, signInOf, records } = setup('sites', { sites: [ACME, SUPPORT] })
    await signInOf('ada')
    expect(setups.read('ada').site).toEqual({ state: 'choosing', sites: [ACME, SUPPORT] })
    expect(records.get('ada')?.site).toBeNull()

    expect(() => setups.chooseSite('ada', 'cloud-other')).toThrow()
    setups.chooseSite('ada', 'cloud-support')
    // The done step keeps the account's sites, so a client can offer the change after a restart of the app.
    expect(setups.read('ada').site).toEqual({ state: 'done', site: SUPPORT, sites: [ACME, SUPPORT] })
    expect(records.get('ada')?.site).toEqual(SUPPORT)
    // The same call changes the site later, with no new sign-in.
    setups.chooseSite('ada', 'cloud-acme')
    expect(records.get('ada')?.site).toEqual(ACME)
  })

  test('a refused sign-in is a failed step with its reason, and nothing is kept', async () => {
    const { setups, ptys, records, settled } = setup('refused')
    await setups.signIn('ada')
    ptys[0]?.emit(CODE_SCREEN)
    ptys[0]?.emit('✗   Authentication failed: Authentication was denied by the user.\r\n')
    ptys[0]?.end(1)
    await settled()
    expect(setups.read('ada').signIn).toMatchObject({ state: 'failed', reason: 'refused' })
    expect(records.has('ada')).toBe(false)
  })

  test('a new code stops the waiting login, and the old login\'s end changes nothing', async () => {
    const { setups, ptys, settled } = setup('new-code')
    await setups.signIn('ada')
    ptys[0]?.emit(CODE_SCREEN)
    await setups.signIn('ada')
    expect(ptys[0]?.stopped).toBe(true)
    ptys[1]?.emit(CODE_SCREEN.replaceAll('A9F8-7E11', 'B1B1-C2C2'))
    await settled()
    // WHY: the first login ended as "cancelled". If that reached the step, the new code would show as a failure.
    expect(setups.read('ada').signIn).toMatchObject({ state: 'code', userCode: 'B1B1-C2C2' })
  })

  test('a sign-in that the CLI refused later reads as refused, in a read and in each event', async () => {
    // WHY: a client that reconnects reads the setup, and one that stays open gets events. Both must show "Sign in again".
    const context = setup('refused-later')
    await context.signInOf('ada')
    expect(context.setups.read('ada').signIn.state).toBe('done')
    context.refused.add('ada')
    expect(context.setups.read('ada').signIn).toMatchObject({ state: 'failed', reason: 'refused' })
    context.setups.setRovoCommands('ada', true)
    expect(context.published.at(-1)?.setup.signIn).toMatchObject({ state: 'failed', reason: 'refused' })
    // A new sign-in is a new start, not a refusal.
    await context.setups.signIn('ada')
    expect(context.setups.read('ada').signIn.state).toBe('starting')
  })

  test('cancel stops the person\'s login', async () => {
    const { setups, ptys, settled } = setup('cancel')
    await setups.signIn('ada')
    ptys[0]?.emit(CODE_SCREEN)
    setups.cancel('ada')
    await settled()
    expect(ptys[0]?.stopped).toBe(true)
    expect(setups.read('ada').signIn).toMatchObject({ state: 'failed', reason: 'cancelled' })
  })
})

describe('the API token sign-in', () => {
  test('a token Atlassian accepts is kept with its site, and the CLI gets it in its environment', async () => {
    const { setups, calls, records } = setup('token')
    await setups.submitApiToken('ada', { email: ' ada@acme.com ', token: 'token-value', site: 'https://acme.atlassian.net/jira' })
    expect(calls[0]?.env).toMatchObject({ TWG_USER: 'ada@acme.com', TWG_TOKEN: 'token-value', TWG_SITE: 'acme.atlassian.net' })
    expect(records.get('ada')).toMatchObject({ method: 'apiToken', account: 'ada@acme.com', site: ACME, credential: { kind: 'apiToken', email: 'ada@acme.com', token: 'token-value' } })
    expect(setups.read('ada')).toMatchObject({ signIn: { state: 'done', method: 'apiToken' }, site: { state: 'done' } })
  })

  test('a token Atlassian refuses is not kept, and the message names no value', async () => {
    const { setups, records } = setup('token-refused', { whoami: { kind: 'cli-error', code: 'AUTH_INVALID', message: 'Authentication failed.' } })
    const refusal = await setups.submitApiToken('ada', { email: 'ada@acme.com', token: 'secret-token-value', site: 'acme.atlassian.net' }).catch((error: Error) => error.message)
    expect(refusal).toBe('Atlassian did not accept this email, token, and site.')
    expect(refusal).not.toContain('secret-token-value')
    expect(records.has('ada')).toBe(false)
    expect(setups.read('ada').signIn).toMatchObject({ state: 'failed', reason: 'refused' })
  })
})

describe('the tools\' calls', () => {
  test('a person with no connection has no calls', () => {
    const { setups } = setup('no-calls')
    expect(setups.callsFor('ada')).toBeNull()
  })

  test('a call runs for the person\'s site unless it names another, with Rovo commands off until the person turns them on', async () => {
    const { setups, signInOf, calls, indexReads } = setup('calls', { sites: [ACME, SUPPORT] })
    await signInOf('ada')
    setups.chooseSite('ada', 'cloud-acme')
    const tools = setups.callsFor('ada')
    if (!tools) throw new Error('no calls')
    const signal = new AbortController().signal
    calls.length = 0

    await tools.run(['jira', 'workitem', 'get'], ['PROJ-1'], null, signal)
    await tools.run(['jira', 'workitem', 'get'], ['PROJ-1'], 'acme-support.atlassian.net', signal)
    expect(calls.map((call) => call.env.TWG_SITE)).toEqual(['acme.atlassian.net', 'acme-support.atlassian.net'])
    expect(calls[0]?.args).toEqual(['jira', 'workitem', 'get', 'PROJ-1', '-o', 'json', '--output-summary', 'none'])
    expect(calls[0]?.env.TWG_COMMAND_SURFACE_RESTRICTION).toBe('basic-v1')
    expect(await tools.sites()).toEqual(['acme.atlassian.net', 'acme-support.atlassian.net'])

    setups.setRovoCommands('ada', true)
    await tools.run(['collaborators'], [], null, signal)
    expect(calls.at(-1)?.env.TWG_COMMAND_SURFACE_RESTRICTION).toBe('full-v1')

    // The command index is read once for each choice, not for each call.
    await tools.catalog()
    await tools.catalog()
    expect(indexReads()).toBe(1)
  })

  test('each person has a setup, a home, and calls of their own', async () => {
    const { setups, signInOf, ptys } = setup('two-people')
    await signInOf('ada')
    expect(setups.read('grace')).toMatchObject({ signIn: { state: 'waiting' }, site: { state: 'waiting' } })
    expect(setups.callsFor('grace')).toBeNull()
    await setups.signIn('grace')
    expect(ptys[1]?.start.cwd).not.toBe(ptys[0]?.start.cwd)
  })
})

describe('an update of the CLI', () => {
  const NEWER = new TextEncoder().encode('the newer build')
  const SUM = createHash('sha256').update(NEWER).digest('hex')
  /** Solus's published release names 10.0.0, and Atlassian serves it. */
  const published = (url: string) => {
    if (url === ATLASSIAN_CLI_RELEASE_URL) return Response.json({ version: '10.0.0', minimumSolus: '0.43.0' })
    if (url.endsWith('/manifest.json')) return Response.json({ version: '10.0.0' })
    if (url.endsWith('/SHA256SUMS-v10.0.0')) return new Response(`${SUM}  twg-darwin-arm64-v10.0.0\n`)
    if (url.endsWith('/twg-darwin-arm64-v10.0.0')) return new Response(NEWER)
    return null
  }

  test('a session that opens brings the CLI to the published version, and the next call runs the new binary', async () => {
    const { setups, signInOf, calls, settled, dataDirectory } = setup('update', { fetch: published })
    await signInOf('ada')
    const tools = setups.callsFor('ada')
    if (!tools) throw new Error('no calls')
    await settled()
    await settled()
    expect(setups.read('ada').install).toEqual({ state: 'done', version: '10.0.0' })
    calls.length = 0
    await tools.run(['whoami'], [], null, new AbortController().signal)
    // WHY: a session stays open across an update. Its calls must not keep the path of a version that was removed.
    expect(calls[0]?.binary).toBe(join(dataDirectory, 'atlassian-cli', 'bin', '10.0.0', 'twg'))
    // The person's sign-in and site are as they were.
    expect(setups.read('ada')).toMatchObject({ signIn: { state: 'done' }, site: { state: 'done' } })
  })

  test('a host that never installed the CLI asks for no release and downloads nothing', async () => {
    const { setups, requested } = setup('update-none', { installed: false, fetch: published })
    await setups.checkForUpdate()
    expect(requested).toEqual([])
  })

  test('a call that Atlassian refuses as too old starts the update at once and says so', async () => {
    let refuse = true
    const { setups, signInOf, requested, settled } = setup('too-old', {
      fetch: published,
      answer: (command) => command === 'jira workitem get' && refuse
        ? { kind: 'usage-error', text: 'Please upgrade this CLI: this CLI is running v9.9.9, below the minimum supported version v10.0.0.' }
        : null,
    })
    await signInOf('ada')
    const tools = setups.callsFor('ada')
    if (!tools) throw new Error('no calls')
    await settled()
    await settled()
    requested.length = 0
    const answer = await tools.run(['jira', 'workitem', 'get'], ['PROJ-1'], null, new AbortController().signal)
    expect(answer).toMatchObject({ kind: 'usage-error' })
    if (answer.kind === 'usage-error') expect(answer.text).toContain('Solus is installing a newer version')
    // WHY: the daily check was made already. Without a check now, each call fails until the next day.
    expect(requested).toContain(ATLASSIAN_CLI_RELEASE_URL)
    refuse = false
  })
})

describe('sign out', () => {
  test('the CLI revokes the token, then the home and the record are gone', async () => {
    const { setups, signInOf, calls, records, dataDirectory } = setup('sign-out')
    await signInOf('ada')
    const home = cliHomeFor(dataDirectory, 'ada')
    expect(existsSync(home.root)).toBe(true)
    calls.length = 0

    await setups.signOut('ada')
    // WHY: only `twg logout` revokes the OAuth token at Atlassian. Removing the files alone leaves a live grant.
    expect(calls.map((call) => call.command)).toEqual(['logout'])
    expect(existsSync(home.root)).toBe(false)
    expect(records.has('ada')).toBe(false)
    expect(setups.read('ada')).toMatchObject({ signIn: { state: 'waiting' }, site: { state: 'waiting' } })
    expect(setups.callsFor('ada')).toBeNull()
  })
})
