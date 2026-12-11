import type { ClientDatabase } from '../../lib/storage/client-database'
import type { SessionShellStore } from '../threads/session-shell'

export function sessionShellCache(database: Pick<ClientDatabase, 'readSync' | 'read' | 'write' | 'removeHost'>): SessionShellStore {
  return {
    loadSync: (hostId, scope) => database.readSync('session-shell', hostId, scope),
    load: (hostId, scope) => database.read('session-shell', hostId, scope),
    save: async (hostId, scope, payload) => database.write('session-shell', hostId, scope, payload),
    forget: async (hostId) => database.removeHost('session-shell', hostId),
  }
}
