import type { HostUpdateStatus, ProviderInstallation, ProviderUpdateStatus, UpdateCheckState } from '@solus/contracts/host-update-types'
import type { ProviderRow } from '../../servers/lib/host-onboarding'
import type { SetupAgent } from '@solus/contracts/types'
import { formatCheckedAt } from '../../settings/lib/update-status-text'
import { isProviderUpdateActive } from '@solus/contracts/host-update-types'
import { providerUpdateDetail } from '@solus/client-core/provider-update-text'
import { setupAgentLabel } from '@solus/client-core/host-update-text'

export function checkStatusLine(check: UpdateCheckState): string {
  switch (check.kind) {
    case 'idle': return check.reason ?? 'Not checked yet'
    case 'checking': return 'Checking for updates…'
    case 'up-to-date': return `Up to date · checked ${formatCheckedAt(check.checkedAt)}`
    case 'available': return `${check.latestVersion} available`
    case 'error': return `${check.message}${check.latestVersion ? ` · last known release ${check.latestVersion}` : ''}`
  }
}

export function hostUpdateLine(status: HostUpdateStatus | undefined): string {
  if (!status) return 'Update status not reported by this host'
  if (status.install === 'desktop') return `Solus ${status.currentVersion} · Updates with the Solus app.`
  if (status.install === 'cloud') return `Solus ${status.currentVersion} · Kept up to date by Solus cloud.`
  return `Solus ${status.currentVersion} · ${checkStatusLine(status.check)}`
}

/** What a provider row can do on its host, decided by its caller. */
export interface ProviderRowActions {
  /** The native updater, for an installation that Solus manages. */
  update: (agent: SetupAgent) => void
  /** Selects the native package that Solus manages, or the installation that was on PATH before. */
  selectInstallation: (agent: SetupAgent, installation: 'native' | 'existing') => void
  /** The person is a host admin and no policy locks updates. */
  mayUpdate: boolean
  /** False on a cloud host: it keeps the installer that its image chose. */
  maySelectInstallation: boolean
}

/**
 * Adds each provider's version, its one update action, and its installation
 * to the rows. The line under the name stays short: the version and one state.
 * The check mark beside the name says the provider is signed in, so the line
 * says only "Not signed in". Where the agent comes from, and the switch to the
 * other installation, are in the row's menu.
 */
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
    // An installation that Solus does not manage (PATH, npm, Homebrew, WinGet)
    // updates by a switch to a native package that Solus manages. The old copy stays.
    const switchToNative = status.installation?.canUpdate === false
    const offersUpdate = status.check.kind === 'available' && (!switchToNative || actions.maySelectInstallation)
    row.detail = versionDetail(row, status, offersUpdate)
    if (offersUpdate && status.check.kind === 'available') {
      row.update = {
        label: `${status.update?.phase === 'failed' ? 'Retry update to' : 'Update to'} ${status.check.latestVersion}`,
        hint: switchToNative ? 'Solus installs its own copy. The current copy stays, and you can go back to it from the row menu.' : undefined,
        disabled: !actions.mayUpdate,
        run: () => {
          if (!actions.mayUpdate) return
          if (switchToNative) actions.selectInstallation(status.agent, 'native')
          else actions.update(status.agent)
        },
      }
    }
    row.installation = installationMenu(status, actions)
  }
  return rows
}

/** "2.1.309 · Up to date", "2.1.309 · Not signed in", then a second line only for a failure or a command to run. */
function versionDetail(row: ProviderRow, status: ProviderUpdateStatus, offersUpdate: boolean): string {
  if (!status.installedVersion) return status.check.kind === 'error' ? `${row.detail}\n${status.check.message}` : row.detail
  const state = row.state === 'available' ? 'Not signed in' : offersUpdate ? null : providerCheckLine(status.check)
  const line = state ? `${status.installedVersion} · ${state}` : status.installedVersion
  // With an Update button, the command to update by hand is noise; a failure is not.
  const below = status.check.kind === 'error' ? status.check.message : offersUpdate && status.update?.phase !== 'failed' ? '' : providerUpdateDetail(status)
  return below ? `${line}\n${below}` : line
}

function providerCheckLine(check: UpdateCheckState): string | null {
  switch (check.kind) {
    case 'idle': return null
    case 'checking': return 'Checking for updates…'
    case 'up-to-date': return 'Up to date'
    case 'available': return `${check.latestVersion} available`
    case 'error': return 'Update check failed'
  }
}

function installedWith(method: ProviderInstallation['method']): string {
  switch (method) {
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
    return { summary: installedWith(installation.method), path: installation.path, change: select('native', 'Use a copy managed by Solus', installation.path ? `Keeps ${installation.path}` : 'Keeps the current copy') }
  }
  return { summary: 'Managed by Solus', path: installation.path, change: installation.existingPath ? select('existing', 'Go back to the PATH installation', `Uses ${installation.existingPath}`) : null }
}

/** "A", "A and B", "A, B, and C". */
function listOf(names: string[]): string {
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`
}

export function providerSummary(status: HostUpdateStatus | undefined): string {
  if (!status) return 'Provider update status is not available'
  const count = status.providers.filter((p) => p.check.kind === 'available').length
  if (count) return `${count} provider update${count === 1 ? '' : 's'} on this computer`
  const installed = status.providers.filter((p) => p.installedVersion)
  if (installed.length && installed.every((p) => p.check.kind === 'up-to-date')) return `${listOf(installed.map((p) => setupAgentLabel(p.agent)))} ${installed.length === 1 ? 'is' : 'are'} up to date`
  return status.providers.some((p) => p.check.kind === 'checking') ? 'Checking provider updates…' : 'Open providers to see update status'
}
