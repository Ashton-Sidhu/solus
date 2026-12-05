import type { ResolvedTerminal, TerminalAppId } from '@solus/contracts/types'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../hosts/hosts.svelte'

export class ToolsStore {
  resolvedTerminal = $state<ResolvedTerminal | null>(null)

  private resolvedTerminalInFlight: Promise<ResolvedTerminal | null> | null = null

  async refreshResolvedTerminal(fallbackTerminalId: TerminalAppId | null): Promise<ResolvedTerminal | null> {
    if (this.resolvedTerminalInFlight) return this.resolvedTerminalInFlight
    const device = hosts.device
    const promise = (async () => {
      if (!device) return null
      return serverConnections.apiFor(device.id).resolveTerminal(fallbackTerminalId)
    })()
      .then((resolved) => {
        this.resolvedTerminal = resolved
        return resolved
      })
      .catch(() => null)
      .finally(() => {
        if (this.resolvedTerminalInFlight === promise) this.resolvedTerminalInFlight = null
      })
    this.resolvedTerminalInFlight = promise
    return promise
  }
}

export const toolsStore = new ToolsStore()
