import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * One person's directory for the Atlassian CLI on this host, and the exact
 * environment of each CLI process (docs/plans/atlassian-cli-server.md §12.3).
 * The CLI keeps its configuration, its cache, and (for an OAuth sign-in) its
 * encrypted credentials in the home. Nothing of the person's real home
 * directory is reached.
 */

/** What signs the CLI in. Both come from the vault; neither is in the CLI home in plain text. */
export type CliCredential =
  /** The root key of the CLI's encrypted store, which holds the OAuth tokens. */
  | { kind: 'oauth'; storageKey: string }
  | { kind: 'apiToken'; email: string; token: string }

export interface CliHome {
  root: string
  config: string
  cache: string
  tmp: string
}

/**
 * The whole environment of a CLI process: one field for each variable, and no
 * others. A type alias, not an interface, so `spawn` takes it as its `env`.
 */
export type CliEnvironment = {
  HOME: string
  USERPROFILE: string
  APPDATA: string
  LOCALAPPDATA: string
  TMPDIR: string
  TEMP: string
  TMP: string
  TWG_CONFIG_DIR: string
  TWG_CACHE_DIR: string
  TWG_AGENT_HOST: 'solus'
  TWG_BACKGROUND_UPDATE_CHECK: '0'
  DO_NOT_TRACK: '1'
  TWG_COMMAND_SURFACE_RESTRICTION: 'basic-v1' | 'full-v1'
  TWG_SECRET_STORE?: 'keychain'
  TWG_AUTH_STORAGE_KEY?: string
  TWG_USER?: string
  TWG_TOKEN?: string
  TWG_SITE?: string
  /** Set for the sign-in under `script(1)` only: a plain terminal with no colour. */
  TERM?: 'dumb'
  NO_COLOR?: '1'
  PATH?: string
  SystemRoot?: string
  SystemDrive?: string
  HTTPS_PROXY?: string
  HTTP_PROXY?: string
  NO_PROXY?: string
  https_proxy?: string
  http_proxy?: string
  no_proxy?: string
  SSL_CERT_FILE?: string
  NODE_EXTRA_CA_CERTS?: string
}

/**
 * The variables of the host that a CLI process gets: the route to the network
 * (a company network can need a proxy and its own certificates) and what an
 * executable needs to start on Windows. No token, no key, no path of the person.
 */
const HOST_VARIABLES = [
  'PATH', 'SystemRoot', 'SystemDrive',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS',
] as const satisfies readonly (keyof CliEnvironment)[]

/** The variables of the host that a CLI process may get. A test gives its own. */
export type HostEnvironment = Pick<CliEnvironment, (typeof HOST_VARIABLES)[number]>

export interface CliEnvironmentOptions {
  /** The site of the connection or of this call; none before the person has a site. */
  site: string | null
  /** The person turned on the commands that use Rovo credits. */
  rovoCommands: boolean
  /** The sign-in itself: only then does the CLI need to be told to use its encrypted store. */
  forLogin: boolean
}

/** The CLI home of a person under this host's data directory. The folder name does not show the person. */
export function cliHomeFor(dataDirectory: string, personKey: string): CliHome {
  const name = createHash('sha256').update(personKey).digest('hex').slice(0, 32)
  const root = join(dataDirectory, 'atlassian-cli', 'homes', name)
  return { root, config: join(root, 'config'), cache: join(root, 'cache'), tmp: join(root, 'tmp') }
}

/** Makes the home's folders, readable by the host's user only. */
export async function prepareCliHome(home: CliHome): Promise<void> {
  for (const folder of [home.root, home.config, home.cache, home.tmp]) {
    await mkdir(folder, { recursive: true, mode: 0o700 })
  }
}

/** Removes the home with the credentials in it: the last step of a sign-out. */
export async function removeCliHome(home: CliHome): Promise<void> {
  await rm(home.root, { recursive: true, force: true })
}

/** The one place that makes a CLI process's environment. */
export function cliEnvironment(
  home: CliHome,
  credential: CliCredential,
  options: CliEnvironmentOptions,
  host: HostEnvironment,
): CliEnvironment {
  const environment: CliEnvironment = {
    HOME: home.root,
    USERPROFILE: home.root,
    APPDATA: home.config,
    LOCALAPPDATA: home.cache,
    TMPDIR: home.tmp,
    TEMP: home.tmp,
    TMP: home.tmp,
    TWG_CONFIG_DIR: home.config,
    TWG_CACHE_DIR: home.cache,
    TWG_AGENT_HOST: 'solus',
    TWG_BACKGROUND_UPDATE_CHECK: '0',
    DO_NOT_TRACK: '1',
    TWG_COMMAND_SURFACE_RESTRICTION: options.rovoCommands ? 'full-v1' : 'basic-v1',
  }
  if (credential.kind === 'oauth') {
    environment.TWG_AUTH_STORAGE_KEY = credential.storageKey
    if (options.forLogin) environment.TWG_SECRET_STORE = 'keychain'
  } else {
    environment.TWG_USER = credential.email
    environment.TWG_TOKEN = credential.token
  }
  if (options.site) environment.TWG_SITE = options.site
  for (const name of HOST_VARIABLES) {
    const value = host[name]
    if (value) environment[name] = value
  }
  return environment
}

/** The variables of this process that a CLI process may get. */
export function hostEnvironment() {
  const picked: HostEnvironment = {}
  for (const name of HOST_VARIABLES) {
    const value = process.env[name]
    if (value) picked[name] = value
  }
  return picked
}
