import type { ProviderUpdateOperation, ProviderUpdateStatus } from '@solus/contracts/host-update-types'

/**
 * The lines a provider row adds below its version: only what the person must
 * know or do now. How the agent was installed stays out of a working row, and
 * so does a finished update: the new version and its check already show it.
 */
export function providerUpdateDetail(status: ProviderUpdateStatus): string {
  const operation = providerOperationText(status.update)
  if (operation) return operation
  const remediation = status.installation?.remediation
  return status.check.kind === 'available' && remediation ? remediation : ''
}

export function providerOperationText(operation: ProviderUpdateOperation | undefined): string | null {
  switch (operation?.phase) {
    case 'downloading': return 'Downloading update…'
    case 'verifying': return 'Verifying update…'
    case 'waiting': return 'Update ready. Waiting for Codex work to finish.'
    case 'switching': return 'Switching to the new Codex version…'
    case 'failed': return operation.message ?? 'Update failed'
  }
  return null
}

export function providerCheckText(status: ProviderUpdateStatus): string {
  switch (status.check.kind) {
    case 'idle': return status.check.reason ?? 'Not checked yet'
    case 'checking': return 'Checking for updates…'
    case 'available': return `${status.check.latestVersion} available`
    case 'up-to-date': return `Up to date · checked ${new Date(status.check.checkedAt).toLocaleString()}`
    case 'error': return `Cannot check for updates: ${status.check.message}${status.check.latestVersion ? ` Last known release: ${status.check.latestVersion}.` : ''}`
  }
}
