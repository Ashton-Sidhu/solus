import type { ProviderUpdateOperation, ProviderUpdateStatus } from '@solus/contracts/host-update-types'

export const AGENT_AUTO_UPDATES_LABEL = 'Automatically update Solus-managed agents'
export const MANAGE_PROVIDER_WITH_SOLUS_DESCRIPTION = 'Solus will install and select its own copy. You can switch back to your current copy later.'

export function providerUpdateManagementText(status: ProviderUpdateStatus, isCloud: boolean): string | null {
  if (isCloud) return status.installedVersion ? 'Updated by Solus Cloud' : null
  const installation = status.installation
  if (!installation || installation.method === 'absent') return null
  if (installation.method === 'override') return 'Custom binary · update manually'
  if (installation.method === 'standalone') return 'Updates through Solus with agy update'
  if (installation.method === 'npm' && installation.canUpdate) return 'Updates through Solus with npm'
  if (!installation.managed) return 'Updates outside Solus'
  return installation.automatic ? 'Automatic updates on' : 'Automatic updates off'
}

export function providerInstallAction(status: ProviderUpdateStatus, isCloud: boolean): { kind: 'manage' | 'update'; label: string } | null {
  if (isCloud || status.installation?.method === 'absent') return null
  if (status.installation?.canUpdate === false && status.installation.canSelectManaged === false) return null
  if (status.installation?.canUpdate === false) return { kind: 'manage', label: 'Manage with Solus' }
  if (status.check.kind !== 'available') return null
  const verb = status.update?.phase === 'failed' ? 'Retry update to' : 'Update to'
  return { kind: 'update', label: `${verb} ${status.check.latestVersion}` }
}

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
