import type { SolusServer } from '../server'
import { KeyConnections } from '../../connection-credentials/key-connections'

export function registerKeyConnectionHandlers(server: SolusServer): void {
  const connections = new KeyConnections()
  server.register('vaultKeyStatus', ([ref]) => connections.status(ref))
  server.register('vaultKeySave', ([input]) => connections.save(input))
  server.register('vaultKeyDisconnect', ([ref]) => connections.disconnect(ref))
}
