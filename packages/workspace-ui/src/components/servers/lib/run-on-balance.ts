import { hostBalancePreference, type HostBalancing } from '@solus/client-core/host-balance'
import type { KnownHostUplink } from '@solus/client-core/known-host'
import type { HostBalancePreference } from '@solus/contracts/settings'
import type { RunConfig } from '@solus/contracts/types'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'
import type { ProjectRef } from '../../../contexts/projects/project-catalog'
import { runDirectoryName, runHost } from '../../../contexts/workspace/run-location'
import { canRunOnHost } from './managed-host'
import { checkoutPathOn, runOnHostAction } from './run-on-hosts'

export interface BalanceCandidate {
  serverId: string
  path: string
  preference: HostBalancePreference
}

interface BalanceServer {
  id: string
  installationId?: string
  readiness: string
  uplink?: KnownHostUplink
}

export interface BalanceCandidatesInput {
  run: RunConfig
  servers: readonly BalanceServer[]
  checkouts: readonly ProjectRef[]
  balancing: HostBalancing
  runsAgent: (serverId: string) => boolean
}

export function balanceCandidates(input: BalanceCandidatesInput): BalanceCandidate[] {
  const { run, servers, checkouts, balancing, runsAgent } = input
  const selectedHostId = runHost(run)
  const candidates: BalanceCandidate[] = []
  for (const server of servers) {
    const preference = hostBalancePreference(balancing, server)
    if (preference === 'manual' || server.readiness !== 'ready') continue
    if (!canRunOnHost(server.uplink) || !runsAgent(server.id)) continue
    const action = runOnHostAction({ hostId: server.id, selectedHostId, run, checkouts, cloneRepoKey: null })
    if (action.kind === 'clone' || action.kind === 'choose-folder') continue
    const path = action.kind === 'checkout'
      ? action.path
      : action.kind === 'chat'
        ? NEW_CHAT_DIRECTORY
        : checkoutPathOn(run, server.id, checkouts) ?? runDirectoryName(run)
    candidates.push({ serverId: server.id, path, preference })
  }
  return candidates
}
