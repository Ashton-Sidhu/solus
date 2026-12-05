export type Freshness = 'empty' | 'cached' | 'synchronizing' | 'live'

export interface DomainSyncState {
  freshness: Freshness
  error: string | null
}
