import { defaultDeviceLabel } from '@solus/client-core/device-label'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { serverConnections } from '@solus/client-core/server-connections'
import { pairServer, requestPairApproval } from '@solus/client-core/pairing'
import type { KnownHost } from '@solus/client-core/known-host'
import { serversStore } from '../../contexts'
import { addOverSshStore } from '../servers/add-over-ssh.store.svelte'


export async function pairWithCode(url: string, code: string | undefined, reportedName?: string, onTailnet = false): Promise<KnownHost> {
  const result = await pairServer({ url, pairToken: code, deviceLabel: defaultDeviceLabel(), serverLabel: '', reportedName, onTailnet })
  await serversStore.savePairedServer(result.server)
  return result.server
}

export interface PairTarget {
  url: string
  installationId?: string
  name?: string
  label?: string
  onTailnet?: boolean
}

export async function pairWithoutCode(target: PairTarget): Promise<KnownHost | null> {
  if (target.installationId && await serverConnections.pairAgain(target.installationId).catch(() => false)) {
    const host = hostCatalog.find(target.installationId)
    if (host) return host
  }
  try {
    const result = await pairServer({ url: target.url, deviceLabel: defaultDeviceLabel(), serverLabel: target.label ?? '', reportedName: target.name, onTailnet: target.onTailnet })
    return result.server
  } catch {
    return null
  }
}

export class ApprovalUnavailableError extends Error {
  constructor() {
    super('That machine runs an older Solus, which does not take approval requests. Use a pairing code.')
    this.name = 'ApprovalUnavailableError'
  }
}

export async function pairWithApproval(url: string, checkCode: string, onWaiting: (start: { expiresAt: number }) => void, signal?: AbortSignal, onTailnet = false): Promise<KnownHost> {
  const outcome = await requestPairApproval({ url, checkCode, deviceLabel: defaultDeviceLabel(), serverLabel: '', onWaiting, signal, onTailnet })
  switch (outcome.status) {
    case 'approved':
      await serversStore.savePairedServer(outcome.result.server)
      return outcome.result.server
    case 'denied':
      throw new Error('The owner of that machine denied the request.')
    case 'expired':
      throw new Error('Nobody approved the request before it expired. Ask again.')
    case 'unavailable':
      throw new ApprovalUnavailableError()
  }
}

export function openSshAdd(sshTarget = ''): void {
  addOverSshStore.ensureDraft()
  if (sshTarget) addOverSshStore.sshTarget = sshTarget
  serversStore.openAddServer('', 'ssh')
}
