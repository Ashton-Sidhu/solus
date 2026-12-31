import { serverConnections } from '@solus/client-core/server-connections'
import { connectionsStore } from '../../../contexts/connections/connections.store.svelte'
import { hostSettingsStore } from '../../../contexts/app/host-settings.store.svelte'
import { serversStore } from '../../../contexts/connections/servers.store.svelte'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { toasts } from '../../../lib/toasts'
import { claudeMcpAddCommand, copiedMcpAddress } from '../lib/outside-apps'
import { serverIdForAppSignIn, UNKNOWN_HOST_TEXT, type AppSignInLinkTarget } from '../lib/app-sign-in'
import type { AppAddressReach } from '../lib/app-addresses'
import { approveSignInRequest } from '../lib/access-tab-requests.svelte'
import type { CopiedValueKind } from '../lib/outside-apps-share'

class OutsideApps {
  acceptedUrl = $state<string | null>(null)
  copyFallback = $state<{ kind: CopiedValueKind; value: string } | null>(null)

  async check(serverId: string): Promise<void> {
    connectionsStore.forgetAppAddressTests(serverId)
    this.acceptedUrl = null
    await connectionsStore.loadAppEndpoint(serverId)
  }

  goOnUntested(url: string): void {
    this.acceptedUrl = url
  }

  async turnOnTailscale(serverId: string, reach: AppAddressReach): Promise<void> {
    if (connectionsStore.appTailscaleBusyServerId !== null) return
    const name = hostLabel(serverId)
    const feature = reach === 'internet' ? 'Tailscale Funnel' : 'Tailscale Serve'
    if (reach === 'internet' && hosts.get(serverId).serverInfoRecord?.remoteAccess === 'off') {
      toasts.error(`Could not turn on ${feature} on ${name}`, { description: 'Funnel makes this host public on the internet. Change Availability from Local only first.' })
      return
    }
    if (connectionsStore.appTailscaleFor(serverId)?.enabled !== true) {
      await connectionsStore.enableAppTailscaleServe(serverId)
    }
    if (reach === 'internet' && !connectionsStore.appTailscaleErrorFor(serverId) && connectionsStore.appTailscaleFor(serverId)?.funnel !== true) {
      await connectionsStore.setAppTailscaleFunnel(serverId, true)
    }

    const error = connectionsStore.appTailscaleErrorFor(serverId) ?? connectionsStore.appTailscaleFor(serverId)?.error
    if (error) {
      toasts.error(`Could not turn on ${feature} on ${name}`, { description: error })
      return
    }
    const endpointError = connectionsStore.appEndpointErrorFor(serverId)
    if (endpointError) {
      toasts.error(`Could not read the Tailscale address for ${name}`, { description: endpointError })
      return
    }
    const address = connectionsStore.appEndpointFor(serverId)?.addresses.find(({ source }) =>
      source === 'tailscale-funnel' || (reach !== 'internet' && source === 'tailscale-serve'),
    )
    if (address) {
      toasts.success(`${feature} is on for ${name}`, { description: address.url })
    } else {
      toasts.info(`Waiting for the Tailscale address for ${name}`, {
        action: { label: 'Check again', onAction: () => void this.check(serverId) },
      })
    }
  }

  async saveAndTestPublicAddress(serverId: string, publicAddress: string): Promise<boolean> {
    if (!await hostSettingsStore.update(serverId, { publicAddress: publicAddress.trim() })) return false
    await connectionsStore.loadAppEndpoint(serverId)
    if (publicAddress.trim() !== '') await connectionsStore.testAppAddress(serverId, 'custom')
    return true
  }

  async copy(kind: CopiedValueKind, value: string): Promise<boolean> {
    const isCopied = await writeClipboard(value)
    if (!isCopied) {
      this.copyFallback = { kind, value }
      toasts.info('Clipboard copy is not available', { description: 'Showing the value instead.' })
    }
    return isCopied
  }

  closeCopyFallback(): void {
    this.copyFallback = null
  }

  async copyMcpAddress(serverId: string, showPage: (serverId: string) => void): Promise<void> {
    let endpoint
    try {
      endpoint = await serverConnections.apiFor(serverId).connectionsAppEndpoint()
    } catch (err) {
      toasts.error('Could not read the MCP address', { description: err instanceof Error ? err.message : String(err) })
      return
    }
    const address = copiedMcpAddress(endpoint, isHostComputer(serverId))
    if (!address) {
      toasts.error(`${hostLabel(serverId)} has no address that this computer reaches`, {
        description: 'Give it one with Tailscale or your own address.',
        action: { label: 'Set up', onAction: () => showPage(serverId) },
      })
      return
    }
    if (!(await this.copy('address', address))) return
    toasts.success('MCP address copied', { description: `Add it to an app, for example: ${claudeMcpAddCommand(address)}` })
  }

  openSignInLink(target: AppSignInLinkTarget, showPage: (serverId: string) => void): void {
    const serverId = serverIdForAppSignIn(target.hostId, serversStore.servers)
    if (serverId === null) {
      toasts.error(UNKNOWN_HOST_TEXT)
      return
    }
    approveSignInRequest.ask(serverId, target.requestId)
    showPage(serverId)
  }

}

export const outsideApps = new OutsideApps()

async function writeClipboard(value: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return false
  return navigator.clipboard.writeText(value).then(() => true, () => false)
}

export function isHostComputer(serverId: string): boolean {
  return hosts.device?.id === serverId
}

export function hostLabel(serverId: string): string {
  return serversStore.servers.find((server) => server.id === serverId)?.label ?? 'this host'
}
