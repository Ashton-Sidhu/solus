import { useSyncExternalStore } from 'react'
import { solus } from '../../runtime'

export function usePairingHolders() {
  useSyncExternalStore(solus.connections.pairingsChanged.subscribe, solus.connections.pairingsRevision)
  return solus.connections.pairingHolders()
}
