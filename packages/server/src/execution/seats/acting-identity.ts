import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { HOST_LOGIN_SEAT, type Seat } from '@solus/contracts/seats'
import { parseUserKey, userKey } from '@solus/contracts/user'
import { ownerKeyOf, seatFor, type Actor } from '../../admission/actor'
import { getCliPath, hostCliEnv, type LaunchOptions, type ProcessUser } from '../../cli-env'
import { hostUserKey, isHostUserKey } from '../../host/host-user'
import type { MemberUser } from '../../host/member-users'
import { createLogger } from '../../logger'
import { MEMBER_GITHUB_FILE } from '../../providers/github/git-credential'
import { dataDir } from '../../platform/paths'
import { applyMemberFiles, type MemberFileChange } from './member-files'
import { useActingScopeSource, useDefaultActingScopeForTests, withActingScope, type ActingScope, type ActingScopeSource } from '../../connection-credentials/acting-scope'

const log = createLogger('main', 'acting-identity')


const GITHUB_ANSWER_TTL_MS = 5 * 60_000

const MEMBER_PASSED_VARIABLES = [
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ', 'TERM', 'TMPDIR', 'SHELL', 'USER', 'LOGNAME',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'SOLUS_DEV_LOG',
] as const

export type MemberGithub =
  | { kind: 'connected'; token: string; login: string }
  | { kind: 'unavailable'; reason: string }

export interface ActingIdentitiesDeps {
  memberToken: (memberKey: string) => Promise<{ accessToken: string; login?: string } | null>
  fetchLogin: (accessToken: string) => Promise<string>
  memberHome: (seat: Extract<Seat, { kind: 'user' }>) => string
  memberSecrets?: (seat: Extract<Seat, { kind: 'user' }>) => string
  gitHelper: () => string | null
  memberUser?: (seat: Extract<Seat, { kind: 'user' }>) => ProcessUser | null
  now: () => number
}

export class ActingIdentity {
  readonly cacheKey: string
  private answer: { github: Promise<MemberGithub>; readAt: number } | null = null
  private settled: MemberGithub | null = null
  private homeWritten = false

  constructor(readonly seat: Seat, private readonly deps: ActingIdentitiesDeps | null) {
    this.cacheKey = seat.kind === 'host-login' ? 'host' : userKey(seat.userId)
  }

  get isHost(): boolean {
    return this.seat.kind === 'host-login'
  }

  github(): Promise<MemberGithub> | null {
    const { seat, deps } = this
    if (seat.kind === 'host-login' || !deps) return null
    const held = this.answer
    if (held && deps.now() - held.readAt < GITHUB_ANSWER_TTL_MS) return held.github
    const github = this.readGithub(seat, deps)
    this.answer = { github, readAt: deps.now() }
    return github
  }

  async gitUnavailableReason(): Promise<string | null> {
    const github = await this.github()
    return github?.kind === 'unavailable' ? github.reason : null
  }

  async env(extra?: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
    await this.github()
    return this.envSync(extra)
  }

  async launchOptions(extra?: NodeJS.ProcessEnv): Promise<LaunchOptions> {
    return this.withUser(await this.env(extra))
  }

  launchOptionsSync(extra?: NodeJS.ProcessEnv): LaunchOptions {
    return this.withUser(this.envSync(extra))
  }

  private withUser(env: NodeJS.ProcessEnv): LaunchOptions {
    const user = this.processUser()
    return user ? { env, user } : { env }
  }

  processUser(): ProcessUser | null {
    const { seat, deps } = this
    if (seat.kind === 'host-login' || !deps?.memberUser) return null
    return deps.memberUser(seat)
  }

  envSync(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const { seat, deps } = this
    if (seat.kind === 'host-login' || !deps) return hostCliEnv(extra)
    const home = deps.memberHome(seat)
    if (!this.homeWritten || !existsSync(join(home, '.gitconfig'))) {
      const user = this.processUser()
      applyMemberFiles(user, [{ kind: 'write', path: join(home, '.gitconfig'), content: memberGitConfig(deps.gitHelper(), { sharedRepositories: user !== null }), mode: 0o600 }])
      this.homeWritten = true
    }
    const env: NodeJS.ProcessEnv = {}
    for (const name of MEMBER_PASSED_VARIABLES) {
      const value = process.env[name]
      if (value !== undefined) env[name] = value
    }
    env.PATH = getCliPath()
    env.HOME = home
    if (deps.memberSecrets) env.TMPDIR = join(home, 'tmp')
    env.GIT_CONFIG_NOSYSTEM = '1'
    env.GIT_TERMINAL_PROMPT = '0'
    const author = this.settled?.kind === 'connected' ? this.settled.login : ''
    const email = author ? `${author}@users.noreply.github.com` : ''
    env.GIT_AUTHOR_NAME = author
    env.GIT_AUTHOR_EMAIL = email
    env.GIT_COMMITTER_NAME = author
    env.GIT_COMMITTER_EMAIL = email
    return { ...extra, ...env }
  }

  secretFilesFolder(): string {
    const { seat, deps } = this
    if (seat.kind === 'host-login' || !deps) return hostSecretFilesFolder()
    return join(deps.memberSecrets?.(seat) ?? join(deps.memberHome(seat), '.solus'), SECRET_FILES_FOLDER)
  }

  forget(): void {
    this.answer = null
  }

  revoke(): void {
    this.answer = null
    this.settled = null
    const { seat, deps } = this
    if (seat.kind === 'host-login' || !deps) return
    let user: ProcessUser | null
    try {
      user = this.processUser()
    } catch {
      return
    }
    applyMemberFiles(user, credentialRemovals(githubFiles(seat, deps)))
  }

  private async readGithub(seat: Extract<Seat, { kind: 'user' }>, deps: ActingIdentitiesDeps): Promise<MemberGithub> {
    const memberKey = userKey(seat.userId)
    let github: MemberGithub
    try {
      const token = await withActingScope({ identity: this, personKey: memberKey }, () => deps.memberToken(memberKey))
      github = token
        ? { kind: 'connected', token: token.accessToken, login: token.login ?? await deps.fetchLogin(token.accessToken) }
        : { kind: 'unavailable', reason: 'Connect GitHub to your Solus account to commit and push on this host.' }
    } catch (error) {
      this.answer = null
      github = { kind: 'unavailable', reason: `Your GitHub connection could not be read: ${error instanceof Error ? error.message : String(error)}` }
    }
    const files = githubFiles(seat, deps)
    if (github.kind === 'connected') applyMemberFiles(this.processUser(), credentialWrites(files, github))
    else {
      applyMemberFiles(this.processUser(), credentialRemovals(files))
      log.warn('member_github_unavailable', { userId: memberKey, reason: github.reason })
    }
    this.settled = github
    return github
  }
}

const SECRET_FILES_FOLDER = 'secret-files'

export function hostSecretFilesFolder(): string {
  return join(dataDir(), SECRET_FILES_FOLDER)
}

/** The 24-hour timers of secret files are only in memory, so boot removes every member's files that a restart left. */
export function removeMemberSecretFiles(seatsRoot: string, users: MemberUser[] | null): void {
  const folders = users
    ? users.map((user) => ({ user: { uid: user.uid }, path: join(user.secrets, SECRET_FILES_FOLDER) }))
    : memberHomes(seatsRoot).map((home) => ({ user: null, path: join(home, '.solus', SECRET_FILES_FOLDER) }))
  for (const folder of folders) {
    try {
      applyMemberFiles(folder.user, [{ kind: 'remove', path: folder.path, recursive: true }])
    } catch (error) {
      log.warn('member_secret_files_remove_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

function memberHomes(seatsRoot: string): string[] {
  const root = join(seatsRoot, 'home')
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name))
}

export const HOST_IDENTITY = new ActingIdentity(HOST_LOGIN_SEAT, null)

export const HOST_SCOPE: ActingScope = { identity: HOST_IDENTITY, personKey: null }

export class ActingIdentities implements ActingScopeSource {
  readonly host = HOST_IDENTITY
  private readonly members = new Map<string, ActingIdentity>()

  constructor(private readonly deps: ActingIdentitiesDeps) {}

  for(seat: Seat): ActingIdentity {
    if (seat.kind === 'host-login') return this.host
    const key = userKey(seat.userId)
    let identity = this.members.get(key)
    if (!identity) {
      identity = new ActingIdentity(seat, this.deps)
      this.members.set(key, identity)
    }
    return identity
  }

  forget(memberUserKey: string): void {
    this.members.get(memberUserKey)?.forget()
  }

  revoke(memberUserKey: string): void {
    this.members.get(memberUserKey)?.revoke()
    this.members.delete(memberUserKey)
    log.info('acting_identity_revoked', { userId: memberUserKey })
  }

  scopeForUser(personKey: string | null): ActingScope {
    return scopeFor(personKey, (key) => this.for({ kind: 'user', userId: parseUserKey(key) }))
  }
}

let current: ActingIdentities | null = null

const hostOnlySource: ActingScopeSource = {
  scopeForUser: (personKey) => scopeFor(personKey, (key) => installedIdentities().for({ kind: 'user', userId: parseUserKey(key) })),
}

function scopeFor(personKey: string | null, memberIdentity: (key: string) => ActingIdentity): ActingScope {
  if (personKey === null) return HOST_SCOPE
  if (isHostUserKey(personKey)) return { identity: HOST_IDENTITY, personKey: hostUserKey() }
  return { identity: memberIdentity(personKey), personKey }
}

export function useActingIdentities(identities: ActingIdentities | null): void {
  current = identities
  useActingScopeSource(identities ?? hostOnlySource)
}

function installedIdentities(): ActingIdentities {
  if (!current) throw new Error('Acting identities are not installed on this server.')
  return current
}

useActingScopeSource(hostOnlySource)

export function withActorScope<T>(actor: Actor, fn: () => T): T {
  return withActingScope({ identity: identityFor(seatFor(actor)), personKey: ownerKeyOf(actor) }, fn)
}

export function withHostScope<T>(fn: () => T): T {
  return withActingScope(HOST_SCOPE, fn)
}

export function actAsHostForTests(): void {
  useDefaultActingScopeForTests(HOST_SCOPE)
}

export function identityFor(seat: Seat): ActingIdentity {
  return seat.kind === 'host-login' ? HOST_IDENTITY : installedIdentities().for(seat)
}


const GH_HOSTS_FILE = ['.config', 'gh', 'hosts.yml'] as const

export function memberGitConfig(gitHelper: string | null, options: { sharedRepositories?: boolean } = {}): string {
  const helpers = [
    '\thelper =',
    ...(gitHelper ? [`\thelper = ${gitConfigValue(gitHelper)}`] : []),
    `\thelper = ${gitConfigValue('!f() { command -v gh >/dev/null 2>&1 && gh auth git-credential "$@"; }; f')}`,
    `\thelper = ${gitConfigValue('!f() { echo quit=1; }; f')}`,
  ]
  return [
    '# Written by Solus for this member. Changes are replaced.',
    '[credential]',
    ...helpers,
    '[url "https://github.com/"]',
    '\tinsteadOf = git@github.com:',
    '\tinsteadOf = ssh://git@github.com/',
    ...(options.sharedRepositories ? ['[safe]', '\tdirectory = *'] : []),
    '',
  ].join('\n')
}

function gitConfigValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

interface GithubFiles {
  token: string
  hosts: string
}

function githubFiles(seat: Extract<Seat, { kind: 'user' }>, deps: ActingIdentitiesDeps): GithubFiles {
  const secrets = deps.memberSecrets?.(seat)
  if (!secrets) {
    const home = deps.memberHome(seat)
    return { token: join(home, ...MEMBER_GITHUB_FILE), hosts: join(home, ...GH_HOSTS_FILE) }
  }
  return { token: join(secrets, 'github.json'), hosts: join(secrets, 'gh', 'hosts.yml') }
}

function credentialWrites(files: GithubFiles, github: Extract<MemberGithub, { kind: 'connected' }>): MemberFileChange[] {
  return [
    { kind: 'write', path: files.token, content: `${JSON.stringify({ token: github.token, login: github.login })}\n`, mode: 0o600 },
    {
      kind: 'write',
      path: files.hosts,
      content: [
        'github.com:',
        '    users:',
        `        ${github.login}:`,
        `            oauth_token: ${github.token}`,
        '    git_protocol: https',
        `    user: ${github.login}`,
        `    oauth_token: ${github.token}`,
        '',
      ].join('\n'),
      mode: 0o600,
    },
  ]
}

function credentialRemovals(files: GithubFiles): MemberFileChange[] {
  return [
    { kind: 'remove', path: files.token },
    { kind: 'remove', path: files.hosts },
  ]
}
