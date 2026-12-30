import { setupAgentLabel } from '@solus/client-core/host-update-text'
import { providerUpdateDetail } from '@solus/client-core/provider-update-text'
import { isProviderUpdateActive, updateCheckError, type HostUpdateStatus } from '@solus/contracts/host-update-types'
import { isServerUpdateActive } from '@solus/contracts/server-update'
import type { SetupAgent } from '@solus/contracts/types'

export interface FleetUpdateRow {
  target: 'solus' | SetupAgent
  label: string
  from: string | null
  /** The known newer version, also when the last check failed. */
  to: string | null
  canInstall: boolean
  checkError: string | null
  /** Why Solus cannot install the known version. */
  remediation: string | null
}

export interface FleetMachineUpdates {
  serverId: string
  host: string
  rows: FleetUpdateRow[]
}

/** The software on one machine that has an update or whose last check failed. */
export function fleetUpdateRows(status: HostUpdateStatus): FleetUpdateRow[] {
  const isUpdatingSolus = isServerUpdateActive(status.serverUpdate?.operation)
  const rows: FleetUpdateRow[] = [
    {
      target: 'solus',
      label: 'Solus',
      from: status.currentVersion,
      to: status.check.kind === 'available' && !isUpdatingSolus ? status.check.latestVersion : null,
      canInstall: status.serverUpdate?.supported === true,
      checkError: updateCheckError(status.check),
      remediation: status.serverUpdate?.reason ?? status.remediation,
    },
    ...status.providers.map((provider): FleetUpdateRow => ({
      target: provider.agent,
      label: setupAgentLabel(provider.agent),
      from: provider.installedVersion,
      to: provider.check.kind === 'available' && !isUpdatingSolus && !isProviderUpdateActive(provider.update) ? provider.check.latestVersion : null,
      canInstall: provider.installation?.canUpdate !== false,
      checkError: updateCheckError(provider.check),
      remediation: providerUpdateDetail(provider) || null,
    })),
  ]
  return rows.filter((row) => row.to !== null || row.checkError !== null)
}
