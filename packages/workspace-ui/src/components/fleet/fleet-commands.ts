import { AppWindow, KeyRound, Radar, ShieldCheck, Unplug } from '@lucide/svelte'
import type { Command } from '../command-palette/lib/commands'
import { connectionsNav } from '../connections/connections-nav.svelte'
import { approveSignInRequest, pairCodeRequest } from '../connections/lib/access-tab-requests.svelte'
import { outsideAppsKeywords } from '../connections/lib/outside-apps'
import { hosts } from '../../contexts/hosts/hosts.svelte'
import { discoverStore } from './discover.store.svelte'

export function fleetPaletteCommands(showHosts: () => void, showSharingAccess: (serverId: string) => void): Command[] {
  return [
    {
      id: 'add-server',
      label: 'Add machine',
      group: 'Servers',
      icon: Unplug,
      keywords: ['add host', 'remote', 'pair', 'connect', 'cloud', 'link', 'machine'],
      run: () => {
        connectionsNav.openAdd()
        showHosts()
      },
    },
    {
      id: 'find-hosts',
      label: 'Find hosts nearby',
      group: 'Servers',
      icon: Radar,
      keywords: ['discover', 'scan', 'lan', 'tailscale', 'nearby', 'ssh config', 'wsl'],
      run: () => {
        connectionsNav.back()
        showHosts()
        void discoverStore.scan()
      },
    },
    {
      id: 'show-pairing-code',
      label: 'Show pairing code',
      group: 'Servers',
      icon: KeyRound,
      keywords: ['pair', 'code', 'pairing', 'access', 'connect device', 'add machine', 'link'],
      run: () => {
        const serverId = (hosts.device ?? hosts.runOn)?.id
        if (!serverId) return showHosts()
        pairCodeRequest.ask(serverId)
        showSharingAccess(serverId)
      },
    },
    {
      id: 'use-solus-in-other-apps',
      label: 'Use Solus in other apps',
      group: 'Servers',
      icon: AppWindow,
      keywords: outsideAppsKeywords(),
      run: () => {
        const serverId = (hosts.device ?? hosts.runOn)?.id
        if (serverId) showSharingAccess(serverId)
        else showHosts()
      },
    },
    {
      id: 'approve-app-sign-in',
      label: 'Approve an app sign-in',
      group: 'Servers',
      icon: ShieldCheck,
      keywords: ['approve', 'sign-in', 'sign in', 'check code', 'mcp', 'outside app', 'oauth', 'login'],
      run: () => {
        const serverId = (hosts.device ?? hosts.runOn)?.id
        if (!serverId) return showHosts()
        approveSignInRequest.ask(serverId)
        showSharingAccess(serverId)
      },
    },
  ]
}
