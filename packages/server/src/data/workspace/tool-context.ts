import type { WorkspaceOperations } from './operations'
import { requireToolPrincipal } from '../../admission/workspace-tool-authority'
import { organizationForNew, recordScopeOf, type Principal } from '../../admission/principal'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import { machineKind } from '../../host/machine-kind'
import { getSessionRecord, isOrganizationWork } from '../sessions/session-records'
import { sessionIdentityOf } from '../sessions/session-identity'
import { solusApiKeepsSessions } from '../sessions/session-lifecycle'

export type WorkspaceToolOperations = Pick<WorkspaceOperations,
  | 'listWorks'
  | 'searchWorks'
  | 'requestWorkReview'
  | 'getWork'
  | 'createWork'
  | 'updateWork'
  | 'listSessions'
  | 'getSession'
  | 'updateSession'
  | 'listSessionLinks'
  | 'createLink'
  | 'deleteLink'
  | 'admitSessionTurn'
>

export type RemoteToolOperations = (sessionId: string) => WorkspaceToolOperations | null

interface Installed { operations: WorkspaceToolOperations; hostId: string; remote?: RemoteToolOperations }

let installed: Installed | undefined
export function installWorkspaceToolOperations(operations: WorkspaceToolOperations, hostId: string, remote?: RemoteToolOperations): () => void {
  const value: Installed = { operations, hostId, remote }; installed = value
  return () => { if (installed === value) installed = undefined }
}

export interface WorkspaceToolContext {
  operations: WorkspaceToolOperations
  context: WorkspaceRequestContext
  remote: boolean
  deliveryActor?: string
}

export async function workspaceToolContext(sessionId?: string, principal: Principal = requireToolPrincipal()): Promise<WorkspaceToolContext> {
  if (!installed) throw new Error('Workspace operations are not initialized.')
  const identity = sessionId ? await sessionIdentityOf(sessionId) : null
  const home = isOrganizationWork(identity) ? identity : null
  if (sessionId && home && machineKind() === 'cloud') {
    const operations = installed.remote?.(sessionId)
    if (!operations) throw new SolusApiError(503, 'unavailable', 'This organization session holds no authority for its Solus API right now. Send the next message from Solus to continue; nothing was saved on this machine.')
    return { operations, remote: true, deliveryActor: home.ownerKey ?? '', context: {
      principal, home: { kind: 'organization', serviceId: 'remote', organizationId: home.organizationId },
      scopes: ['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write'],
      actingAgent: { sessionId, organizationId: home.organizationId },
    } }
  }
  return hostToolContext(installed, sessionId, principal)
}

/** Where clients read the place of a session in the list, so a change to that place goes there and nowhere else. */
export async function sessionListContext(sessionId: string, principal: Principal = requireToolPrincipal()): Promise<WorkspaceToolContext> {
  if (!installed) throw new Error('Workspace operations are not initialized.')
  return solusApiKeepsSessions() ? workspaceToolContext(sessionId, principal) : hostToolContext(installed, sessionId, principal)
}

async function hostToolContext(installed: Installed, sessionId: string | undefined, principal: Principal): Promise<WorkspaceToolContext> {
  const session = sessionId ? await getSessionRecord(recordScopeOf(principal), sessionId) : null
  return { operations: installed.operations, remote: false, context: {
    principal, home: { kind: 'local', hostId: installed.hostId },
    scopes: ['issues:read', 'issues:write', 'works:read', 'works:write', 'sessions:read', 'sessions:write'],
    actingAgent: { sessionId, organizationId: session?.organizationId ?? organizationForNew(principal) },
  } }
}
