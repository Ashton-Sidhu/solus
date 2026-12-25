import { ArtifactsConflictError, ArtifactsNotFoundError, createArtifactsClient, type RepoHandle } from '@cloudflare/artifacts'
import { createCloudflareTransport } from '@cloudflare/artifacts/server'
import { isStorageRepositoryName } from '../../data/storage-repository-name'
import type { RepositoryProvider } from './repository-provider'

export interface ArtifactsEnvironment {
  SOLUS_ARTIFACTS_ACCOUNT_ID?: string
  SOLUS_ARTIFACTS_NAMESPACE?: string
  SOLUS_SESSION_ARTIFACTS_NAMESPACE?: string
  SOLUS_ARTIFACTS_API_TOKEN?: string
}

export class ArtifactsRepositoryProvider implements RepositoryProvider {
  readonly storageScope: string
  private readonly client

  constructor(
    private readonly accountId: string,
    private readonly namespace: string,
    apiToken: string,
    private readonly signal?: AbortSignal,
    requestFetch: typeof fetch = fetch,
  ) {
    if (!/^[a-f0-9]{32}$/.test(accountId) || !/^[a-z0-9][a-z0-9-]*$/.test(namespace) || !apiToken) throw new Error('Invalid Artifacts account, namespace or server credential.')
    this.storageScope = `${accountId}/${namespace}`
    this.client = createArtifactsClient({
      transport: createCloudflareTransport({ accountId, apiToken, fetch: requestFetch }),
    })
  }

  static fromEnvironment(
    env: ArtifactsEnvironment,
    namespaceVariable: 'SOLUS_ARTIFACTS_NAMESPACE' | 'SOLUS_SESSION_ARTIFACTS_NAMESPACE',
    feature: string,
    signal?: AbortSignal,
    requestFetch: typeof fetch = fetch,
  ): ArtifactsRepositoryProvider {
    const accountId = env.SOLUS_ARTIFACTS_ACCOUNT_ID
    const namespace = env[namespaceVariable]
    const credential = env.SOLUS_ARTIFACTS_API_TOKEN
    if (!accountId || !namespace || !credential) throw new Error(`${feature} needs SOLUS_ARTIFACTS_ACCOUNT_ID, ${namespaceVariable} and SOLUS_ARTIFACTS_API_TOKEN.`)
    return new ArtifactsRepositoryProvider(accountId, namespace, credential, signal, requestFetch)
  }

  private options() {
    const timeout = AbortSignal.timeout(30_000)
    return { signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout }
  }

  private repo(repository: string) {
    if (!isStorageRepositoryName(repository)) throw new Error('Invalid Solus repository name.')
    return this.client.repo(this.namespace, repository)
  }

  private async open(repo: RepoHandle) {
    try {
      return await repo.get(this.options())
    } catch (error) {
      if (!(error instanceof ArtifactsNotFoundError)) throw error
    }
    try {
      return await this.client.createRepo(this.namespace, { name: repo.name, defaultBranch: 'main' }, this.options())
    } catch (error) {
      if (!(error instanceof ArtifactsConflictError)) throw error
      return repo.get(this.options())
    }
  }

  async remote(repository: string, access: 'read' | 'write'): Promise<{ url: string; token: string }> {
    const repo = this.repo(repository)
    const info = await this.open(repo).catch(() => {
      throw new Error('The Artifacts repository could not be opened.')
    })
    const remote = URL.parse(info?.remote)
    if (remote?.protocol !== 'https:' || remote.host !== `${this.accountId}.artifacts.cloudflare.net` || remote.username || remote.password || remote.search || remote.hash) throw new Error('Unexpected Artifacts Git remote.')
    const issued = await repo.tokens.create({ scope: access, ttlSeconds: 900 }, this.options()).catch(() => {
      throw new Error('The Artifacts repository token could not be issued.')
    })
    return { url: info.remote, token: issued.plaintext }
  }

  async readFile(repository: string, commit: string, path: string): Promise<string> {
    return this.repo(repository).fileText({ ref: commit, path }, this.options()).catch(() => {
      throw new Error('The Artifacts repository file could not be read.')
    })
  }

  async remove(repository: string): Promise<void> {
    const repo = this.repo(repository)
    try {
      await repo.delete(this.options())
    } catch (error) {
      if (!(error instanceof ArtifactsNotFoundError)) throw new Error('The Artifacts work repository could not be removed.')
    }
    try {
      await repo.get(this.options())
    } catch (error) {
      if (error instanceof ArtifactsNotFoundError) return
    }
    throw new Error('The Artifacts work repository deletion was not confirmed.')
  }
}
