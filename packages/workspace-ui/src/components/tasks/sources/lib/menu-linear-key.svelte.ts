import type { KeyConnectionState } from '@solus/client-core/key-connection-store'
import { hosts } from '../../../../contexts/hosts/hosts.svelte'
import { keyConnectionFor } from '../../../settings/key-connections.store'

const LINEAR_REF = { kind: 'provider', provider: 'linear' } as const

export class MenuLinearKey {
  #seen = $state<KeyConnectionState | null>(null)
  readonly connection

  constructor(readonly serverId: string) {
    this.connection = keyConnectionFor(serverId, LINEAR_REF)
  }

  get state(): KeyConnectionState {
    return this.#seen ?? this.connection.current
  }

  watch(): () => void {
    this.#seen = this.connection.current
    return this.connection.subscribe(() => { this.#seen = this.connection.current })
  }

  get canSave(): boolean {
    if (this.state.location === 'account') return true
    return this.state.location === 'host' && hosts.get(this.serverId).me.may('host.admin.connections')
  }
}
