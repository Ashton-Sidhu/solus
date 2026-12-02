import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import type {
  AtlassianCliInstallStep, AtlassianCliSetup, AtlassianCliSignInMethod, AtlassianCliSignInStep, AtlassianCliSite, AtlassianCliSiteStep,
} from '@solus/contracts/atlassian-cli'
import { createLogger } from '../../logger'
import type { AtlassianCliCalls } from './atlassian-cli-server'
import { cliEnvironment, cliHomeFor, prepareCliHome, removeCliHome, type CliCredential, type CliHome, type HostEnvironment } from './cli-home'
import { startCliLogin, type CliLogin, type PtySession } from './cli-login'
import { CliReleases } from './cli-release'
import { runCli, runCliProcess, type CliAnswer, type CliCall, type CliOutput } from './cli-run'
import { AtlassianCliRuntime } from './cli-runtime'
import { parseCommandCatalog, type CommandCatalog } from './command-catalog'
import { preparePty, startInPty, type PtyStart } from './pty'

const log = createLogger('integrations', 'atlassian-cli/atlassian-cli-setup.ts')

/**
 * The setup of the Atlassian CLI server on this host
 * (docs/plans/atlassian-cli-server.md §13): the install of the binary, each
 * person's sign-in, and each person's site. The host owns it, so a download
 * continues when a dialog closes and each client shows the same step. It also
 * gives the tools their calls, because it is the one place that knows a
 * person's CLI home, credential, and site.
 */

/** What Solus keeps for a person who completed the setup. The credential part is a secret. */
export interface CliConnectionRecord {
  method: AtlassianCliSignInMethod
  /** The account at Atlassian, for the connection's label. */
  account: string
  credential: CliCredential
  /** The site the person's calls use. Null until they have chosen one of several. */
  site: AtlassianCliSite | null
  sites: AtlassianCliSite[]
  /** The person turned on the commands that use Rovo credits. */
  rovoCommands: boolean
}

/** Where the records are kept: the vault on this host. A test gives a map. */
export interface CliConnectionStore {
  read(personKey: string): CliConnectionRecord | null
  save(personKey: string, record: CliConnectionRecord): void
  remove(personKey: string): void
}

export interface ApiTokenInput {
  email: string
  token: string
  /** The site as the person typed it: a host name or a URL. */
  site: string
}

export interface AtlassianCliSetupsDeps {
  dataDirectory: string
  platform: string
  arch: string
  fetch: typeof fetch
  host: HostEnvironment
  connections: CliConnectionStore
  /** A person's setup changed: each of their clients gets the whole record. */
  publish(personKey: string, setup: AtlassianCliSetup): void
  /** The person's connection was refused after the setup (their connection row says so). Absent: never. */
  needsSignIn?(personKey: string): boolean
  /** The version of this Solus: a published CLI version is used only by a Solus that is new enough for it (§16). */
  solusVersion: string
  /** The seams a test replaces: the pseudo-terminal, a call, and a raw process. */
  startPty?: (start: PtyStart) => PtySession
  run?: (call: CliCall) => Promise<CliAnswer>
  runProcess?: (call: CliCall) => Promise<CliOutput>
  version?: string
}

interface PersonSetup {
  signIn: AtlassianCliSignInStep
  site: AtlassianCliSiteStep
  login: CliLogin | null
}

const siteSchema = z.object({ name: z.string().min(1), url: z.string().min(1), cloudId: z.string().min(1) })
/** `twg access -o json`: the sites of the account, as a list of their own or under each product. */
const accessSchema = z.object({
  data: z.object({
    sites: z.array(siteSchema).optional(),
    products: z.array(z.object({ sites: z.array(siteSchema).optional() })).optional(),
  }),
})
const whoamiSchema = z.object({ data: z.object({ email: z.string().optional(), name: z.string().optional() }) })

const JSON_OUTPUT = ['-o', 'json', '--output-summary', 'none']
const REFUSED_SIGN_IN: AtlassianCliSignInStep = { state: 'failed', reason: 'refused', message: 'Atlassian did not accept the saved sign-in. Sign in again.' }

/** The site step of a kept record: its site with the account's sites, or the choice the person still has to make. */
function siteStepOf(record: Pick<CliConnectionRecord, 'site' | 'sites'>): AtlassianCliSiteStep {
  return record.site ? { state: 'done', site: record.site, sites: record.sites } : { state: 'choosing', sites: record.sites }
}
const SIGN_IN_FIRST = 'Install the Atlassian CLI first.'

/** `acme.atlassian.net` for a site given as a host name or a URL. */
function hostNameOf(site: string): string {
  return site.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
}

function sitesOf(answer: CliAnswer): AtlassianCliSite[] {
  if (answer.kind !== 'data') return []
  const parsed = accessSchema.safeParse(answer.json)
  if (!parsed.success) return []
  const all = parsed.data.data.sites ?? (parsed.data.data.products ?? []).flatMap((product) => product.sites ?? [])
  const byCloudId = new Map(all.map((site) => [site.cloudId, site]))
  return [...byCloudId.values()]
}

/** The CLI's words when Atlassian's update policy refuses a version that is too old. */
const TOO_OLD = /below the minimum supported version/i
const TOO_OLD_ANSWER: CliAnswer = {
  kind: 'usage-error',
  text: 'The Atlassian CLI on this host is older than Atlassian permits. Solus is installing a newer version. Try again in a minute.',
}

function saysTooOld(answer: CliAnswer): boolean {
  if (answer.kind === 'usage-error') return TOO_OLD.test(answer.text)
  return answer.kind === 'cli-error' && TOO_OLD.test(answer.message)
}

export class AtlassianCliSetups {
  private readonly runtime: AtlassianCliRuntime
  private readonly releases: CliReleases
  private readonly people = new Map<string, PersonSetup>()
  private readonly catalogs = new Map<string, Promise<CommandCatalog>>()
  private revision = 0

  constructor(private readonly deps: AtlassianCliSetupsDeps) {
    this.runtime = new AtlassianCliRuntime({
      directory: join(this.root, 'bin'),
      platform: deps.platform,
      arch: deps.arch,
      fetch: deps.fetch,
      version: deps.version,
      // The install is the host's: each person with a setup in progress sees the same step.
      onChange: () => { for (const personKey of this.people.keys()) this.changed(personKey) },
    })
    this.releases = new CliReleases({ fetch: deps.fetch, solusVersion: deps.solusVersion })
  }

  // ── Updates ──

  /**
   * Brings the installed CLI to the version this host must have (§16). It asks
   * which version at most once each day, and does nothing on a host that never
   * installed the CLI. `force` asks now, for a CLI that Atlassian just refused.
   * A failure changes nothing: the installed version stays in use.
   */
  async checkForUpdate(force = false): Promise<void> {
    if (!this.runtime.installedVersion()) return
    const target = await this.releases.target(force)
    await this.runtime.updateTo(target.version)
    await this.runtime.removeOlderVersions()
  }

  private get root(): string {
    return join(this.deps.dataDirectory, 'atlassian-cli')
  }

  // ── The record ──

  /** The person's setup now. A person who completed it has the done steps of their connection. */
  read(personKey: string): AtlassianCliSetup {
    const install = this.runtime.status()
    const person = this.people.get(personKey)
    const record = this.deps.connections.read(personKey)
    const rovoCommands = record?.rovoCommands ?? false
    const signIn: AtlassianCliSignInStep = person?.signIn ?? (record ? { state: 'done', method: record.method, account: record.account } : { state: 'waiting' })
    const site: AtlassianCliSiteStep = person?.site ?? (record ? siteStepOf(record) : { state: 'waiting' })
    // A sign-in that the CLI refused after the setup reads as refused, in an answer and in an event alike.
    const refused = signIn.state === 'done' && this.deps.needsSignIn?.(personKey) === true
    return { install, signIn: refused ? REFUSED_SIGN_IN : signIn, site, rovoCommands, revision: this.revision }
  }

  private person(personKey: string): PersonSetup {
    let person = this.people.get(personKey)
    if (!person) {
      const now = this.read(personKey)
      person = { signIn: now.signIn, site: now.site, login: null }
      this.people.set(personKey, person)
    }
    return person
  }

  private changed(personKey: string): void {
    this.revision += 1
    this.deps.publish(personKey, this.read(personKey))
  }

  private setSignIn(personKey: string, signIn: AtlassianCliSignInStep): void {
    this.person(personKey).signIn = signIn
    this.changed(personKey)
  }

  private setSite(personKey: string, site: AtlassianCliSiteStep): void {
    this.person(personKey).site = site
    this.changed(personKey)
  }

  // ── Install ──

  /** Starts the install for this person's dialog. It is one install for the host. */
  async install(personKey: string): Promise<AtlassianCliInstallStep> {
    this.person(personKey)
    return this.runtime.install()
  }

  // ── Sign-in ──

  /** Starts the OAuth sign-in. A sign-in in progress is stopped first: "New code" is this call. */
  async signIn(personKey: string): Promise<void> {
    const binary = this.runtime.binaryPath()
    if (!binary) throw new Error(SIGN_IN_FIRST)
    const person = this.person(personKey)
    person.login?.cancel()
    await person.login?.result
    this.setSite(personKey, { state: 'waiting' })
    this.setSignIn(personKey, { state: 'starting' })

    const home = cliHomeFor(this.deps.dataDirectory, personKey)
    // A new sign-in starts from an empty home: an older encrypted store cannot be read with a new key.
    await removeCliHome(home)
    await prepareCliHome(home)
    const credential: CliCredential = { kind: 'oauth', storageKey: randomBytes(32).toString('base64url') }
    const env = cliEnvironment(home, credential, { site: null, rovoCommands: false, forLogin: true }, this.deps.host)
    const ptyDeps = { platform: this.deps.platform, driverDirectory: this.root }
    await preparePty(ptyDeps)
    const startPty = this.deps.startPty ?? ((start: PtyStart) => startInPty(start, ptyDeps))

    const login = startCliLogin({
      start: (onOutput) => startPty({ binary, args: ['login'], env, cwd: home.root, onOutput }),
      onCode: (code) => this.setSignIn(personKey, { state: 'code', ...code }),
      onApproved: () => this.setSignIn(personKey, { state: 'finishing' }),
    })
    person.login = login
    void login.result.then(async (result) => {
      // A newer sign-in replaced this one: its end changes nothing.
      if (person.login !== login) return
      person.login = null
      if (result.kind === 'failed') {
        log.info('atlassian_cli_sign_in_failed', { personKey, reason: result.reason })
        return this.setSignIn(personKey, { state: 'failed', reason: result.reason, message: result.message })
      }
      await this.signedIn(personKey, home, { method: 'oauth', credential, account: result.account, givenSite: null })
    })
  }

  /** Signs in with an API token: kept only after Atlassian accepted it. Throws a plain message that names no value. */
  async submitApiToken(personKey: string, input: ApiTokenInput): Promise<void> {
    if (!this.runtime.binaryPath()) throw new Error(SIGN_IN_FIRST)
    const person = this.person(personKey)
    person.login?.cancel()
    const home = cliHomeFor(this.deps.dataDirectory, personKey)
    await removeCliHome(home)
    await prepareCliHome(home)
    this.setSignIn(personKey, { state: 'finishing' })
    const credential: CliCredential = { kind: 'apiToken', email: input.email.trim(), token: input.token.trim() }
    const answer = await this.call(home, credential, hostNameOf(input.site), false, ['whoami'], [], new AbortController().signal)
    if (answer.kind !== 'data') {
      const message = answer.kind === 'cli-error' && answer.code.startsWith('AUTH_')
        ? 'Atlassian did not accept this email, token, and site.'
        : 'Solus could not check the token with Atlassian. Try again.'
      this.setSignIn(personKey, { state: 'failed', reason: answer.kind === 'cli-error' ? 'refused' : 'cli', message })
      throw new Error(message)
    }
    await this.signedIn(personKey, home, { method: 'apiToken', credential, account: input.email.trim(), givenSite: hostNameOf(input.site) })
  }

  /** The CLI has a working sign-in: the account's label and its sites are read, then the record is kept. */
  private async signedIn(
    personKey: string,
    home: CliHome,
    signedIn: { method: AtlassianCliSignInMethod; credential: CliCredential; account: string | null; givenSite: string | null },
  ): Promise<void> {
    const { method, credential, givenSite } = signedIn
    const signal = new AbortController().signal
    this.setSite(personKey, { state: 'loading' })
    const who = whoamiSchema.safeParse((await this.call(home, credential, givenSite, false, ['whoami'], [], signal).then((answer) => answer.kind === 'data' ? answer.json : null)))
    const account = (who.success ? who.data.data.email ?? who.data.data.name : undefined) ?? signedIn.account ?? 'Atlassian'
    let sites = sitesOf(await this.call(home, credential, givenSite, false, ['access'], [], signal))
    // An API token names its site; the list can be empty when the token cannot read it.
    if (givenSite && !sites.some((site) => hostNameOf(site.url) === givenSite)) {
      sites = [{ name: givenSite.split('.')[0] ?? givenSite, url: `https://${givenSite}`, cloudId: givenSite }, ...sites]
    }
    const chosen = givenSite ? sites.find((site) => hostNameOf(site.url) === givenSite) ?? null : sites.length === 1 ? sites[0] ?? null : null
    this.deps.connections.save(personKey, { method, account, credential, site: chosen, sites, rovoCommands: false })
    this.person(personKey).signIn = { state: 'done', method, account }
    if (sites.length > 0) this.setSite(personKey, siteStepOf({ site: chosen, sites }))
    else this.setSite(personKey, { state: 'failed', message: 'Solus could not read the sites of this account.' })
    log.info('atlassian_cli_signed_in', { personKey, method, sites: sites.length })
  }

  // ── Site ──

  /** The person picked one of their sites. Also the way to change it later. */
  chooseSite(personKey: string, cloudId: string): void {
    const record = this.deps.connections.read(personKey)
    const site = record?.sites.find((candidate) => candidate.cloudId === cloudId)
    if (!record || !site) throw new Error('That site is not one of this account\'s sites.')
    this.deps.connections.save(personKey, { ...record, site })
    this.person(personKey).signIn = { state: 'done', method: record.method, account: record.account }
    this.setSite(personKey, siteStepOf({ site, sites: record.sites }))
  }

  /** Reads the account's sites again, for a list that did not load or that changed at Atlassian. */
  async reloadSites(personKey: string): Promise<void> {
    const record = this.deps.connections.read(personKey)
    if (!record) throw new Error('Sign in to Atlassian first.')
    this.setSite(personKey, { state: 'loading' })
    const home = cliHomeFor(this.deps.dataDirectory, personKey)
    const sites = sitesOf(await this.call(home, record.credential, record.site ? hostNameOf(record.site.url) : null, false, ['access'], [], new AbortController().signal))
    if (sites.length === 0) return this.setSite(personKey, { state: 'failed', message: 'Solus could not read the sites of this account.' })
    const site = record.site && sites.some((candidate) => candidate.cloudId === record.site?.cloudId) ? record.site : sites.length === 1 ? sites[0] ?? null : null
    this.deps.connections.save(personKey, { ...record, sites, site })
    this.setSite(personKey, siteStepOf({ site, sites }))
  }

  // ── Ways out ──

  /** Stops what is in progress for this person: their sign-in, else the download. */
  cancel(personKey: string): void {
    const person = this.people.get(personKey)
    if (person?.login) return person.login.cancel()
    if (this.runtime.status().state === 'downloading') this.runtime.cancel()
  }

  /** Ends the person's connection: the CLI revokes an OAuth token, then the home and the record go. */
  async signOut(personKey: string): Promise<void> {
    const person = this.people.get(personKey)
    person?.login?.cancel()
    const record = this.deps.connections.read(personKey)
    const home = cliHomeFor(this.deps.dataDirectory, personKey)
    if (record?.method === 'oauth' && this.runtime.binaryPath()) {
      // `twg logout` revokes the token at Atlassian. When it fails, the local sign-in still goes.
      const answer = await this.call(home, record.credential, null, false, ['logout'], [], new AbortController().signal)
      if (answer.kind !== 'data') log.warn('atlassian_cli_logout_failed', { personKey, outcome: answer.kind })
    }
    await removeCliHome(home)
    this.deps.connections.remove(personKey)
    this.people.delete(personKey)
    this.changed(personKey)
    log.info('atlassian_cli_signed_out', { personKey })
  }

  /** Turns the commands that use Rovo credits on or off for the person. */
  setRovoCommands(personKey: string, rovoCommands: boolean): void {
    const record = this.deps.connections.read(personKey)
    if (!record) throw new Error('Sign in to Atlassian first.')
    this.deps.connections.save(personKey, { ...record, rovoCommands })
    this.changed(personKey)
  }

  // ── The tools' calls ──

  /** One JSON call of the CLI for a person. */
  private call(home: CliHome, credential: CliCredential, site: string | null, rovoCommands: boolean, path: readonly string[], args: readonly string[], signal: AbortSignal): Promise<CliAnswer> {
    const binary = this.runtime.binaryPath()
    if (!binary) return Promise.resolve({ kind: 'failed', reason: 'not-started' })
    const env = cliEnvironment(home, credential, { site, rovoCommands, forLogin: false }, this.deps.host)
    return (this.deps.run ?? runCli)({ binary, args: [...path, ...args, ...JSON_OUTPUT], env, cwd: home.root, signal, command: path.join(' ') })
  }

  /** The commands of the installed CLI, read once for each version and for Rovo commands on or off. It needs no sign-in. */
  private catalog(binary: string, home: CliHome, credential: CliCredential, rovoCommands: boolean): Promise<CommandCatalog> {
    const key = `${binary}\u0000${rovoCommands}`
    let catalog = this.catalogs.get(key)
    if (!catalog) {
      const env = cliEnvironment(home, credential, { site: null, rovoCommands, forLogin: false }, this.deps.host)
      catalog = (this.deps.runProcess ?? runCliProcess)({ binary, args: ['help', '--all', '-o', 'jsonl', '--output-summary', 'none'], env, cwd: home.root, signal: new AbortController().signal, command: 'help --all' })
        .then((output) => {
          if (output.kind !== 'ended') throw new Error('The Atlassian CLI gave no command index.')
          return parseCommandCatalog(output.stdout)
        })
      this.catalogs.set(key, catalog)
      // A failed read is not kept: the next call tries again.
      catalog.catch(() => this.catalogs.delete(key))
    }
    return catalog
  }

  /** What the three tools use for this person, or null when they have no connection or the CLI is not installed. */
  callsFor(personKey: string): AtlassianCliCalls | null {
    if (!this.runtime.binaryPath() || !this.deps.connections.read(personKey)) return null
    // A session that opens is the moment the daily check is made.
    void this.checkForUpdate()
    const home = cliHomeFor(this.deps.dataDirectory, personKey)
    // Each call reads the record again: the person can change their site or sign out between two calls.
    const record = () => {
      const current = this.deps.connections.read(personKey)
      if (!current) throw new Error('The Atlassian connection is gone. The person sets it up in Settings → MCP.')
      return current
    }
    return {
      catalog: () => {
        const { credential, rovoCommands } = record()
        // The binary is read at each use: an update can change it between two calls of one session.
        const binary = this.runtime.binaryPath()
        if (!binary) return Promise.reject(new Error('The Atlassian CLI is not installed on this host.'))
        return this.catalog(binary, home, credential, rovoCommands)
      },
      run: async (path, args, site, signal) => {
        const { credential, rovoCommands, site: own } = record()
        const answer = await this.call(home, credential, site ?? (own ? hostNameOf(own.url) : null), rovoCommands, path, args, signal)
        if (!saysTooOld(answer)) return answer
        // Atlassian refused this version: the host updates now, not at its next daily check.
        void this.checkForUpdate(true)
        return TOO_OLD_ANSWER
      },
      sites: async () => record().sites.map((site) => hostNameOf(site.url)),
    }
  }
}
