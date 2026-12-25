import { PERMISSION_MODES, type PermissionMode } from '@solus/contracts/types'
import { createLogger } from '../../../logger'
import type { CodexAppServerClient } from './codex-agent'
import { approvalPolicyFor } from './codex-utils'
import type { ConfigRequirements, SandboxMode } from './generated/v2'

const log = createLogger('main', 'codex-requirements.ts')

const REQUIREMENTS_READ_TIMEOUT_MS = 5000

const SANDBOX_MODE_OF = {
  supervised: 'read-only',
  'accept-edits': 'workspace-write',
  auto: 'workspace-write',
  'full-access': 'danger-full-access',
  plan: 'read-only',
} as const satisfies Record<PermissionMode, SandboxMode>

export function codexManagedModes(requirements: ConfigRequirements | null | undefined): PermissionMode[] | undefined {
  const sandboxes = requirements?.allowedSandboxModes
  const approvals = requirements?.allowedApprovalPolicies
  if (!sandboxes && !approvals) return undefined
  const modes = PERMISSION_MODES.filter((mode) =>
    (!sandboxes || sandboxes.includes(SANDBOX_MODE_OF[mode]))
    && (!approvals || approvals.includes(approvalPolicyFor(mode))))
  return modes.length === PERMISSION_MODES.length || modes.length === 0 ? undefined : modes
}

export async function readCodexManagedModes(client: CodexAppServerClient): Promise<PermissionMode[] | undefined> {
  try {
    const response = await client.request('configRequirements/read', undefined, REQUIREMENTS_READ_TIMEOUT_MS)
    return codexManagedModes(response?.requirements)
  } catch (error) {
    log.info('codex_requirements_unread', { error: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}
