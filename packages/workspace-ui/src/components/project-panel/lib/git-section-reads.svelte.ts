import { untrack } from 'svelte'
import type { HostApi } from '@solus/client-core/host-api'
import type { SessionEnvironmentStore } from '../../../contexts/git/session-environment.store.svelte'
import type { RepositorySetupStore } from '../../../contexts/git/repository-setup.store.svelte'

interface GitSectionReads {
  readonly active: boolean
  readonly serverId: string
  readonly cwd: string | null
  readonly api: HostApi
  environment: Pick<SessionEnvironmentStore, 'watchDetails'>
  repository: Pick<RepositorySetupStore, 'ensure'>
}

export function useGitSectionReads(reads: GitSectionReads): void {
  $effect(() => {
    if (!reads.active || !reads.cwd || reads.cwd === '~') return
    const { api, serverId, cwd } = reads
    untrack(() => reads.repository.ensure(api, serverId, cwd))
  })

  $effect(() => {
    if (!reads.active || !reads.cwd || reads.cwd === '~') return
    const { serverId, cwd } = reads
    return untrack(() => reads.environment.watchDetails(serverId, cwd))
  })
}
