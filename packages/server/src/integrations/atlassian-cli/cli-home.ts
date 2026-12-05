import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'


export type CliCredential =
  | { kind: 'oauth'; storageKey: string }
  | { kind: 'apiToken'; email: string; token: string }

export interface CliHome {
  root: string
  config: string
  cache: string
  tmp: string
}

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

const HOST_VARIABLES = [
  'PATH', 'SystemRoot', 'SystemDrive',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS',
] as const satisfies readonly (keyof CliEnvironment)[]

export type HostEnvironment = Pick<CliEnvironment, (typeof HOST_VARIABLES)[number]>

export interface CliEnvironmentOptions {
  site: string | null
  rovoCommands: boolean
  forLogin: boolean
}

export function cliHomeFor(dataDirectory: string, personKey: string): CliHome {
  const name = createHash('sha256').update(personKey).digest('hex').slice(0, 32)
  const root = join(dataDirectory, 'atlassian-cli', 'homes', name)
  return { root, config: join(root, 'config'), cache: join(root, 'cache'), tmp: join(root, 'tmp') }
}

export async function prepareCliHome(home: CliHome): Promise<void> {
  for (const folder of [home.root, home.config, home.cache, home.tmp]) {
    await mkdir(folder, { recursive: true, mode: 0o700 })
  }
}

export async function removeCliHome(home: CliHome): Promise<void> {
  await rm(home.root, { recursive: true, force: true })
}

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

export function hostEnvironment() {
  const picked: HostEnvironment = {}
  for (const name of HOST_VARIABLES) {
    const value = process.env[name]
    if (value) picked[name] = value
  }
  return picked
}
