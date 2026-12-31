import type { HostUpdateStatus, ProviderInstallation, ProviderUpdateStatus, UpdateCheckState } from '@solus/contracts/host-update-types'
import type { ProviderRow } from '../../servers/lib/host-onboarding'
import type { SetupAgent } from '@solus/contracts/types'
import { formatCheckedAt } from '../../settings/lib/update-status-text'
import { isProviderUpdateActive, updateCheckError } from '@solus/contracts/host-update-types'
import type { ServerUpdateOperation } from '@solus/contracts/server-update'
import { MANAGE_PROVIDER_WITH_SOLUS_DESCRIPTION, providerInstallAction, providerUpdateDetail, providerUpdateManagementText } from '@solus/client-core/provider-update-text'
import { setupAgentLabel } from '@solus/client-core/host-update-text'

export function checkStatusLine(check: UpdateCheckState): string {
  switch (check.kind) {
    case 'idle': return check.reason ?? 'Not checked yet'
    case 'checking': return 'Checking for updates…'
    case 'up-to-date': return `Up to date · checked ${formatCheckedAt(check.checkedAt)}`
    case 'available': return `${check.latestVersion} available${check.checkError ? ` · latest check failed: ${check.checkError}` : ''}`
    case 'error': return `${check.message}${check.latestVersion ? ` · last known release ${check.latestVersion}` : ''}`
  }
}

export function hostUpdateLine(status: HostUpdateStatus | undefined): string {
  if (!status) return 'Update status not reported by this host'
  if (status.install === 'desktop') return `${status.currentVersion} · Updates with the Solus app`
  if (status.install === 'cloud') return `${status.currentVersion} · Updated by Solus cloud`
  return `${status.currentVersion} · ${checkStatusLine(status.check)}`
}

export function hostOperationLine(operation: ServerUpdateOperation): string | null {
  if (operation.phase === 'succeeded') return null
  const line = operation.phase === 'failed' ? 'Update failed'
    : operation.phase === 'cancelled' ? 'Update cancelled'
      : `Updating to ${operation.version}…`
  return operation.message ? `${line}: ${operation.message}` : line
}

export interface ProviderRowActions {
  update: (agent: SetupAgent) => void
  selectInstallation: (agent: SetupAgent, installation: 'native' | 'existing') => void
  checkAgain: () => void
  mayUpdate: boolean
  maySelectInstallation: boolean
}

export function providerUpdateRows(rows: ProviderRow[], updates: ProviderUpdateStatus[], actions: ProviderRowActions): ProviderRow[] {
  for (const row of rows) {
    const status = updates.find((item) => item.agent === row.id)
    if (!status) continue
    if (isProviderUpdateActive(status.update)) {
      row.state = 'busy'
      row.detail = providerUpdateDetail(status)
      row.disabled = true
      continue
    }
    if (row.state === 'busy') {
      if (status.installedVersion && row.detail === 'Installing…') row.detail = 'Updating…'
      continue
    }
    const isCloud = !actions.maySelectInstallation
    const action = providerInstallAction(status, isCloud)
    if (status.installation?.method === 'override' && row.actionLabel === 'Add') {
      row.disabled = true
      row.detail = 'Configured binary unavailable'
    }
    row.detail = versionDetail(row, status, isCloud, action?.kind)
    if (action) {
      row.update = {
        label: action.label,
        confirmation: action.kind === 'manage' ? MANAGE_PROVIDER_WITH_SOLUS_DESCRIPTION : undefined,
        disabled: !actions.mayUpdate,
        run: () => {
          if (!actions.mayUpdate) return
          if (action.kind === 'manage') actions.selectInstallation(status.agent, 'native')
          else actions.update(status.agent)
        },
      }
    }
    const checkError = isCloud ? null : updateCheckError(status.check)
    if (checkError) {
      row.updateCheck = {
        text: `Could not check for ${status.check.kind === 'available' ? 'a newer version' : 'updates'}. ${checkError}`,
        retry: { run: actions.checkAgain, disabled: !actions.mayUpdate },
      }
    }
    row.installation = installationMenu(status, actions)
  }
  return rows
}

function versionDetail(row: ProviderRow, status: ProviderUpdateStatus, isCloud: boolean, action?: 'manage' | 'update'): string {
  const management = providerUpdateManagementText(status, isCloud)
  const check = isCloud || action === 'update' || (management && status.check.kind === 'up-to-date')
    || (row.state === 'available' && !management) || !status.installedVersion
    ? null : providerCheckLine(status.check)
  const signIn = status.installedVersion ? row.signInText : null
  const line = [status.installedVersion ?? row.detail, management, signIn, check].filter(Boolean).join(' · ')
  const below = isCloud || status.check.kind === 'error' ? ''
    : action && status.update?.phase !== 'failed' ? '' : providerUpdateDetail(status)
  return below ? `${line}\n${below}` : line
}

function providerCheckLine(check: UpdateCheckState): string | null {
  switch (check.kind) {
    case 'idle': case 'error': return null
    case 'checking': return 'Checking for updates…'
    case 'up-to-date': return 'Up to date'
    case 'available': return `${check.latestVersion} available`
  }
}

function installedWith(method: ProviderInstallation['method']): string {
  switch (method) {
    case 'override': return 'Custom binary'
    case 'npm': return 'Installed with npm'
    case 'homebrew': return 'Installed with Homebrew'
    case 'winget': return 'Installed with WinGet'
    default: return 'Installed on this host’s PATH'
  }
}

function installationMenu(status: ProviderUpdateStatus, actions: ProviderRowActions): ProviderRow['installation'] {
  const installation = status.installation
  if (!installation || installation.method === 'absent') return undefined
  const select = (to: 'native' | 'existing', label: string, description: string) => actions.maySelectInstallation
    ? { label, description, disabled: !actions.mayUpdate, run: () => { if (actions.mayUpdate) actions.selectInstallation(status.agent, to) } }
    : null
  if (!installation.managed) {
    return { summary: installedWith(installation.method), path: installation.path, change: null }
  }
  return { summary: 'Managed by Solus', path: installation.path, change: installation.existingPath ? select('existing', 'Go back to the PATH installation', `Uses ${installation.existingPath}`) : null }
}

function listOf(names: string[]): string {
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`
}

export function providerSummary(status: HostUpdateStatus | undefined): string {
  if (!status) return 'Provider update status is not available'
  const count = status.providers.filter((p) => p.check.kind === 'available').length
  if (count) return `${count} provider update${count === 1 ? '' : 's'} on this computer`
  const failed = status.providers.filter((p) => updateCheckError(p.check))
  if (failed.length) return `Could not check ${listOf(failed.map((p) => setupAgentLabel(p.agent)))} for updates`
  const installed = status.providers.filter((p) => p.installedVersion)
  if (installed.length && installed.every((p) => p.check.kind === 'up-to-date')) return `${listOf(installed.map((p) => setupAgentLabel(p.agent)))} ${installed.length === 1 ? 'is' : 'are'} up to date`
  return status.providers.some((p) => p.check.kind === 'checking') ? 'Checking provider updates…' : 'Open providers to see update status'
}
