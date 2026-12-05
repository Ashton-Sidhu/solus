import { Package, Settings, Smartphone } from '@lucide/svelte'
import { openRunApp } from './device-view-state.svelte'
import type { Via } from '@solus/contracts/analytics-events'
import { devicesStore } from '../../../contexts/devices/devices.store.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import type { Command } from '../../command-palette/lib/commands'
import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'


export interface DeviceShell {
  openDevices(sessionId?: string, serverId?: string, opts?: { automatic?: boolean }): void
  showSettings(tab: SettingsTab, via: Via): void
  focusedChatTabId: string | null
  fallbackServerId: string
  serverIdForSession(sessionId: string): string
  sessionFor(tabId: string): { id: string } | undefined
}

export function deviceCommands(shell: DeviceShell): Command[] {
  return [{
    id: 'run-app',
    label: 'Builds',
    group: 'View',
    icon: Package,
    keywords: ['production', 'release', 'run app', 'build install', 'native', 'ios', 'android'],
    run: () => {
      const sessionId = shell.focusedChatTabId ? shell.sessionFor(shell.focusedChatTabId)?.id : undefined
      const serverId = sessionId ? shell.serverIdForSession(sessionId) : shell.fallbackServerId
      openRunApp(shell, serverId, sessionId)
    },
  }, {
    id: 'open-devices',
    label: 'Open Devices',
    group: 'View',
    icon: Smartphone,
    keywords: ['device', 'simulator', 'emulator', 'ios', 'android', 'iphone', 'ipad', 'phone', 'native'],
    run: () => shell.openDevices(),
  }, {
    id: 'open-device-settings',
    label: 'Open device settings',
    group: 'General',
    icon: Settings,
    keywords: ['device', 'simulator', 'emulator', 'agent access', 'ssh', 'setup', 'preferences'],
    run: () => shell.showSettings('devices', 'palette'),
  }]
}

export async function revealDeviceSurface(
  shell: DeviceShell,
  serverId: string,
  payload: { sessionId: string; openedBy: 'user' | 'agent' },
): Promise<void> {
  if (!devicesStore.state(serverId)) await devicesStore.load(serverId)
  const settings = devicesStore.state(serverId)?.settings
  if (payload.openedBy === 'agent' && settings?.autoShowAgentDevices === false) return
  const focusedTabId = shell.focusedChatTabId
  const focusedSessionId = focusedTabId ? shell.sessionFor(focusedTabId)?.id : undefined
  if (focusedSessionId !== payload.sessionId) return
  shell.openDevices(payload.sessionId, serverId, { automatic: payload.openedBy === 'agent' })
  requestInputFocus()
}
