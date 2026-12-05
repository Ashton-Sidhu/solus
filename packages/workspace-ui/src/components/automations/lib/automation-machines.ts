import type { HostReadiness } from '@solus/client-core/host-readiness'
import type { KnownHostUplink } from '@solus/client-core/known-host'
import { managedHostStateLabel } from '../../servers/lib/managed-host'

export interface AutomationMachine {
  id: string
  label: string
  readiness: HostReadiness
  uplink?: KnownHostUplink
}

export interface AutomationMachineOption {
  value: string
  label: string
  disabled: boolean
}

export const NO_MACHINE_LABEL = 'Choose a machine'

export function automationMachineOptions(
  machines: readonly AutomationMachine[],
  supportsAutomations: (serverId: string) => boolean,
): AutomationMachineOption[] {
  const options: AutomationMachineOption[] = []
  for (const machine of machines) {
    const state = managedHostStateLabel(machine.uplink)
    if (state) options.push({ value: machine.id, label: `${machine.label} · ${state}`, disabled: true })
    else if (machine.readiness === 'ready' && supportsAutomations(machine.id)) {
      options.push({ value: machine.id, label: machine.label, disabled: false })
    }
  }
  return options
}

export function canSaveAutomationTo(options: readonly AutomationMachineOption[], serverId: string | null | undefined): boolean {
  return !!serverId && options.some((option) => option.value === serverId && !option.disabled)
}

export function selectableAutomationMachine(options: readonly AutomationMachineOption[], serverId: string | null | undefined): string {
  if (serverId && canSaveAutomationTo(options, serverId)) return serverId
  return options.find((option) => !option.disabled)?.value ?? ''
}

export function automationListMachineIds(machines: readonly AutomationMachine[]): string[] {
  return machines.filter((machine) => machine.readiness === 'ready').map((machine) => machine.id)
}
