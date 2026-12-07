import { hostPolicy } from '@solus/client-core/host-policy'
import { localApi } from '@solus/client-core/local-api'
import { isAbsoluteHostPath } from '@solus/contracts/host-path'
import type { RunConfig, Session } from '@solus/contracts/types'
import { workPolicy } from '../../../contexts/policy/work-policy.svelte'
import { canDriveSession } from '../../../contexts/sharing/resource-roles'
import { runHost } from '../../../contexts/workspace/run-location'
import { fileReferenceText } from '../../editor/reference-tokens'
import { pendingQuestionForPrompt } from './pending-question'

export function canInsertAttachmentPath(serverId: string, run?: RunConfig, session?: Session): boolean {
  return run?.permissionMode === 'full-access'
    && hostPolicy.isClientMachine(serverId)
    && hostPolicy.isClientMachine(runHost(run))
    && !session?.readOnlyReason
    && !pendingQuestionForPrompt(session)
    && !workPolicy(serverId, session?.organizationId).modeDenial('full-access')
    && canDriveSession(serverId, session?.id, 'drive.prompt')
    && canDriveSession(serverId, session?.id, 'drive.attach')
}

export function localFileReference(file: File): string | null {
  const path = localApi.getPathForFile(file)
  return path && isAbsoluteHostPath(path) ? fileReferenceText(path) : null
}
