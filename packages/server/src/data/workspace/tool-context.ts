import type { WorkspaceOperations } from './operations'
import { workspaceToolAuthority } from '../../admission/workspace-tool-authority'
import { INTERNAL_PRINCIPAL, organizationForNew, recordScopeOf } from '../../admission/principal'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import { machineKind } from '../../host/machine-kind'
import { getSessionRecord, isOrganizationWork } from '../sessions/session-records'
import { sessionIdentityOf } from '../sessions/session-identity'

export type RemoteToolOperations = (sessionId: string) => WorkspaceOperations | null

interface Installed { operations: WorkspaceOperations; hostId: string; remote?: RemoteToolOperations }

let installed: Installed | undefined
export function installWorkspaceToolOperations(operations: WorkspaceOperations, hostId: string, remote?: RemoteToolOperations): () => void {
  const value: Installed = { operations, hostId, remote }; installed = value
  return () => { if (installed === value) installed = undefined }
}

export interface WorkspaceToolContext {
  operations: WorkspaceOperations
  context: WorkspaceRequestContext
  remote: boolean
  deliveryActor?: string
}

export async function workspaceToolContext(sessionId?: string): Promise<WorkspaceToolContext> {
  if (!installed) throw new Error('Workspace operations are not initialized.')
  const principal = workspaceToolAuthority() ?? INTERNAL_PRINCIPAL
  const identity = sessionId ? await sessionIdentityOf(sessionId) : null
  const home = isOrganizationWork(identity) ? identity : null
  if (sessionId && home && machineKind() === 'cloud') {
    const operations = installed.remote?.(sessionId)
    if (!operations) throw new SolusApiError(503, 'CAPABILITY_UNAVAILABLE', 'This organization session holds no authority for its Solus API right now. Send the next message from Solus to continue; nothing was saved on this machine.')
    return { operations, remote: true, deliveryActor: home.ownerKey ?? '', context: {
      principal, home: { kind: 'organization', serviceId: 'remote', organizationId: home.organizationId },
      scopes: ['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write'],
      actingAgent: { sessionId, organizationId: home.organizationId },
    } }
  }
  const session = sessionId ? await getSessionRecord(recordScopeOf(principal), sessionId) : null
  return { operations: installed.operations, remote: false, context: {
    principal, home: { kind: 'local', hostId: installed.hostId },
    scopes: ['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write'],
    actingAgent: { sessionId, organizationId: session?.organizationId ?? organizationForNew(principal) },
  } }
}
