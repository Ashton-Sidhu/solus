import type { ManagedHostKey, ManagedSessionSettingKey } from '@solus/contracts/policy'
import { HostPolicies } from '@solus/contracts/host-policies'
import { serversStore } from '../../../contexts'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { policiesOn } from '../../../contexts/policy/work-policy.svelte'
import { hostLockNote, pairingLockNote, solusToolsLock } from './lib/host-locks'
import { managedSettingNote, type ManagedSettingNote } from './lib/managed-setting-note'

export function settingsPolicies(): HostPolicies {
  return (hosts.device ?? hosts.runOn)?.policies ?? HostPolicies.none
}

export function managedSetting(key: ManagedSessionSettingKey): ManagedSettingNote {
  return managedSettingNote(settingsPolicies(), serversStore.organizations, key)
}

export function hostLock(serverId: string, key: ManagedHostKey): ManagedSettingNote | undefined {
  return hostLockNote(policiesOn(serverId), key)
}

export function pairingLock(serverId: string): ManagedSettingNote | undefined {
  return pairingLockNote(policiesOn(serverId))
}

export function solusToolsPolicyLock(serverId: string): ReturnType<typeof solusToolsLock> {
  return solusToolsLock(policiesOn(serverId))
}

export function updatesLock(serverId: string): ManagedSettingNote | undefined {
  const message = policiesOn(serverId).updatesManagedMessage()
  return message ? { lockedEverywhere: true, lines: [message] } : undefined
}

export function deviceUpdatesLock(): ManagedSettingNote | undefined {
  const device = hosts.device
  return device ? updatesLock(device.id) : undefined
}
