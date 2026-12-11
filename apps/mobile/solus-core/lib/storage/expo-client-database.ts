import { openDatabaseSync } from 'expo-sqlite'
import { ClientDatabase } from './client-database'

export const clientDatabase = new ClientDatabase({ open: () => openDatabaseSync('solus-client.db') })
