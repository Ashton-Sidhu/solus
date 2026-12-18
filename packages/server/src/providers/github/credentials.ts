import { homedir } from 'node:os'
import { z } from 'zod'
import { githubAccountsFor, parseGithubScopes, type GithubAccountChoice } from '@solus/contracts/github-auth'
import type { AuthStatus, DeviceCodePrompt, GithubDelegatedCredential } from '@solus/contracts/types'
import type { ProviderRef } from '@solus/contracts/vault'
import { runAsync } from '../../git/exec'
import { getHostConfig } from '../../host/settings'
import { createLogger } from '../../logger'
import { currentPersonKey } from '../../connection-credentials/acting-scope'
import { credentialLocationOf, isMachineOwner, usesAccountIntegration, connectionCredentials, type ConnectionCredentials } from '../../connection-credentials/connection-credentials'
import type { ProviderAuth } from '../types'
import { authorizeWithDeviceFlow } from './auth'
import { GITHUB_CLIENT_ID } from './client-id'
import { clearDelegation, clearOwnerAccountToken, loadDelegation, loadOwnerAccountToken, saveDelegation, saveOwnerAccountToken } from './delegation-store'
import { clientFor, type GitHubClient } from './octokit'


const log = createLogger('main', 'github-credentials')

export type GithubCredentialSource = 'account' | 'delegated' | 'host' | 'gh-cli'

export interface GithubCredential {
  source: GithubCredentialSource
  token: string
  unixSocket?: string
  login?: string
}

export interface GithubStoredToken {
  accessToken: string
  scope: string
  login?: string
}

export const githubStoredTokenSchema = z.object({
  accessToken: z.string(),
  scope: z.string(),
  login: z.string().optional(),
})

const GITHUB: ProviderRef = { kind: 'provider', provider: 'github' }

export interface GithubDelegations {
  load(deviceId: string): GithubDelegatedCredential | null
  save(deviceId: string, credential: GithubDelegatedCredential): void
  clear(deviceId: string): void
}

export interface GitHubCredentialsDeps {
  credentials: () => ConnectionCredentials
  ghToken: (host: string, login?: string) => Promise<string>
  ghUnixSocket: (host: string) => Promise<string>
  delegations: GithubDelegations
  ownerAccountCopy: { load(): string | null; save(accessToken: string): void; clear(): void }
  checkoutOwnerOf: (cwd: string) => Promise<string | null>
  accountChoice: () => GithubAccountChoice
}

interface Source {
  from: GithubCredentialSource
  optional: boolean
}

const ANY_DIRECTORY = homedir()

const GH_TIMEOUT_MS = 15_000

const GH_TOKEN_TTL_MS = 5 * 60_000

function toStatus(token: GithubStoredToken | null): AuthStatus {
  if (!token) return { connected: false }
  return {
    connected: true,
    login: token.login,
    scopes: token.scope ? parseGithubScopes(token.scope) : undefined,
  }
}

export class GitHubCredentials implements ProviderAuth {
  private readonly connecting = new Map<string, AbortController>()
  private readonly ghCredentialByLogins = new Map<string, { credential: Promise<GithubCredential | null>; readAt: number }>()
  private ownerCopyToken: string | null = null

  constructor(private readonly deps: GitHubCredentialsDeps) {}

  private sourcesFor(personKey: string | null): Source[] {
    const location = credentialLocationOf(personKey)
    if (location.kind === 'host') {
      return [{ from: 'delegated', optional: false }, { from: 'host', optional: true }, { from: 'gh-cli', optional: false }]
    }
    if (isMachineOwner(personKey)) {
      return [{ from: 'delegated', optional: false }, { from: 'account', optional: true }, { from: 'gh-cli', optional: false }]
    }
    if (location.kind === 'account') return [{ from: 'account', optional: false }]
    return []
  }

  async chain(host: string, cwd?: string, repository?: string): Promise<GithubCredential[]> {
    const personKey = currentPersonKey()
    const sources = this.sourcesFor(personKey)
    const logins = this.loginsFor(sources, host, repository)
    const ruled = await this.ruledCredential(host, logins, githubAccountsFor({ ...this.deps.accountChoice(), account: undefined }, repository))
    const chain: GithubCredential[] = []
    for (const { from, optional } of sources) {
      if (ruled && from !== 'delegated' && !chain.includes(ruled)) chain.push(ruled)
      if (ruled && from === 'gh-cli') continue
      const read = this.read(from, personKey, host, cwd, logins)
      const credential = optional
        ? await read.catch((error) => {
          if (from === 'account') log.warn('github_account_token_unreadable', { error: error instanceof Error ? error.message : String(error) })
          return null
        })
        : await read
      if (credential) chain.push(credential)
    }
    return chain
  }

  accountKey(host: string, repository: string): string {
    return this.loginsFor(this.sourcesFor(currentPersonKey()), host, repository).join(',')
  }

  private loginsFor(sources: Source[], host: string, repository: string | undefined): string[] {
    if (host !== 'github.com' || !sources.some(({ from }) => from === 'gh-cli')) return []
    return githubAccountsFor(this.deps.accountChoice(), repository)
  }

  async clients(host: string, cwd?: string, repository?: string): Promise<GitHubClient[]> {
    return Promise.all((await this.chain(host, cwd, repository)).map(clientFor))
  }

  accountToken(): Promise<GithubStoredToken | null> {
    return this.deps.credentials().read(currentPersonKey(), GITHUB, githubStoredTokenSchema)
  }

  async clear(): Promise<void> {
    this.deps.credentials().remove(currentPersonKey(), GITHUB)
  }

  delegated(deviceId: string): string | null {
    try {
      return this.deps.delegations.load(deviceId)?.accessToken ?? null
    } catch {
      return null
    }
  }

  delegate(deviceId: string, credential: GithubDelegatedCredential): void {
    this.deps.delegations.save(deviceId, credential)
  }

  ownerAccountCopy(): string | null {
    try {
      return this.deps.ownerAccountCopy.load()
    } catch {
      return null
    }
  }

  forgetOwnerAccountCopy(): void {
    this.ownerCopyToken = null
    this.deps.ownerAccountCopy.clear()
  }

  private keepOwnerAccountCopy(token: string): void {
    if (token === this.ownerCopyToken) return
    try {
      this.deps.ownerAccountCopy.save(token)
      this.ownerCopyToken = token
    } catch (error) {
      log.warn('github_owner_account_copy_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  revokeDelegation(deviceId: string): void {
    this.deps.delegations.clear(deviceId)
  }

  async connect(onUserCode: (c: DeviceCodePrompt) => void): Promise<AuthStatus> {
    if (usesAccountIntegration()) throw new Error('Connect GitHub on your account website.')
    if (!GITHUB_CLIENT_ID) throw new Error('GitHub client ID not configured')
    const who = currentPersonKey() ?? 'host'
    if (this.connecting.has(who)) throw new Error('A GitHub connection is already in progress.')
    const abort = new AbortController()
    this.connecting.set(who, abort)
    try {
      const token = await authorizeWithDeviceFlow(onUserCode, abort.signal)
      this.deps.credentials().save(currentPersonKey(), GITHUB, token)
      return toStatus(token)
    } finally {
      this.connecting.delete(who)
    }
  }

  cancelConnect(): void {
    this.connecting.get(currentPersonKey() ?? 'host')?.abort()
  }

  async getAccessToken(): Promise<string> {
    const token = await this.accountToken()
    if (!token) throw new Error('GitHub is not connected')
    return token.accessToken
  }

  async status(): Promise<AuthStatus> {
    return toStatus(await this.accountToken())
  }

  async hasCredential(host: string, cwd?: string): Promise<boolean> {
    return (await this.chain(host, cwd)).length > 0
  }

  async disconnect(): Promise<void> {
    await this.clear()
    log.info('github_disconnected')
  }

  private async read(from: GithubCredentialSource, personKey: string | null, host: string, cwd: string | undefined, logins: string[]): Promise<GithubCredential | null> {
    const signedWith = (token: string | null | undefined): GithubCredential | null => token ? { source: from, token } : null
    switch (from) {
      case 'delegated': {
        const ownerKey = cwd ? await this.deps.checkoutOwnerOf(cwd) : null
        return signedWith(ownerKey ? this.delegated(ownerKey) : null)
      }
      case 'host':
        return signedWith((await this.deps.credentials().read(personKey, GITHUB, githubStoredTokenSchema))?.accessToken)
      case 'account': {
        if (host !== 'github.com') return null
        const token = (await this.deps.credentials().read(personKey, GITHUB, githubStoredTokenSchema))?.accessToken
        if (token && isMachineOwner(personKey)) this.keepOwnerAccountCopy(token)
        return signedWith(token)
      }
      case 'gh-cli':
        return this.ghCredential(host, logins)
    }
  }

  private async ruledCredential(host: string, logins: string[], ruleLogins: string[]): Promise<GithubCredential | null> {
    if (logins.length === 0 || ruleLogins.length === 0) return null
    const credential = await this.ghCredential(host, logins)
    return credential?.login && ruleLogins.includes(credential.login) ? credential : null
  }

  private ghCredential(host: string, logins: string[]): Promise<GithubCredential | null> {
    const key = [host, ...logins].join('\u0000')
    const cached = this.ghCredentialByLogins.get(key)
    if (cached && Date.now() - cached.readAt < GH_TOKEN_TTL_MS) return cached.credential
    log.info('gh_credential_lookup_started', { host, logins })
    const credential = this.ghToken(host, logins)
      .then(async (found): Promise<GithubCredential | null> => {
        if (!found) {
          log.warn('gh_credential_unavailable', { host, error: 'gh auth token returned no token' })
          return null
        }
        const unixSocket = (await this.deps.ghUnixSocket(host).catch(() => '')).trim()
        if (!unixSocket) return { source: 'gh-cli', ...found }
        log.info('gh_credential_unix_socket', { host })
        return { source: 'gh-cli', ...found, unixSocket }
      })
      .catch((error) => {
        log.warn('gh_credential_unavailable', { host, error: error instanceof Error ? error.message : String(error) })
        return null
      })
    this.ghCredentialByLogins.set(key, { credential, readAt: Date.now() })
    return credential
  }

  private async ghToken(host: string, logins: string[]): Promise<{ token: string; login?: string } | null> {
    for (const login of logins) {
      const token = await this.deps.ghToken(host, login).catch((error) => {
        log.warn('gh_account_unavailable', { host, login, error: error instanceof Error ? error.message : String(error) })
        return ''
      })
      if (token) return { token, login }
    }
    const token = await this.deps.ghToken(host)
    return token ? { token } : null
  }
}

const HOST_DEPS: GitHubCredentialsDeps = {
  credentials: connectionCredentials,
  ghToken: (host, login) => runAsync('gh', ['auth', 'token', '--hostname', host, ...(login ? ['--user', login] : [])], ANY_DIRECTORY, { timeout: GH_TIMEOUT_MS }),
  ghUnixSocket: (host) => runAsync('gh', ['config', 'get', 'http_unix_socket', '--host', host], ANY_DIRECTORY, { timeout: GH_TIMEOUT_MS }),
  delegations: { load: loadDelegation, save: saveDelegation, clear: clearDelegation },
  ownerAccountCopy: { load: loadOwnerAccountToken, save: saveOwnerAccountToken, clear: clearOwnerAccountToken },
  checkoutOwnerOf: async (cwd) => {
    const { dispatchCheckoutOwnerKeyOf } = await import('../../project-config/dispatch-checkouts')
    return dispatchCheckoutOwnerKeyOf(cwd)
  },
  accountChoice: () => getHostConfig().config.githubAccounts,
}

let installed: GitHubCredentials | null = null

export function useGitHubCredentials(next: GitHubCredentials | null): void {
  installed = next
}

export function githubCredentials(): GitHubCredentials {
  installed ??= new GitHubCredentials(HOST_DEPS)
  return installed
}
